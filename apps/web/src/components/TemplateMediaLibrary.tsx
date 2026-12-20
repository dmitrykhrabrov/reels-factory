import { useEffect, useRef, useState, type FormEvent } from 'react';
import type {
  PatchTemplateMediaDto,
  TemplateMediaDto,
  TemplateMediaUploadResponseDto,
} from '@reels/api-client';
import { api } from '../lib/api';
import { toUiError, type UiError } from '../lib/errors';
import { formatBytes, formatDateTime } from '../lib/format';
import { newIdempotencyKey } from '../lib/idempotency';
import {
  rightsLabel,
  templateMediaKindLabel,
  templateMediaRightsConfirmed,
  templateMediaStatusLabel,
} from '../lib/media';
import {
  buildTemplateMediaUploadForm,
  extensionForMime,
  safeFileName,
  templateMediaAccept,
  templateMediaIsVideo,
  templateMediaUploadSignature,
} from '../lib/template-media';
import type { UserRole } from '../lib/types';
import { ErrorNotice } from './ErrorNotice';

const PAGE_SIZE = 12;
const MEDIA_KINDS: Array<TemplateMediaDto['kind']> = ['photo', 'video', 'meme', 'author_video'];

type KindFilter = '' | TemplateMediaDto['kind'];
type StatusFilter = '' | TemplateMediaDto['status'];

interface UploadFormState {
  kind: TemplateMediaDto['kind'];
  rights: string;
  rights_basis: string;
}

const EMPTY_UPLOAD_FORM: UploadFormState = {
  kind: 'photo',
  rights: 'own',
  rights_basis: '',
};

interface EditState {
  rights: string;
  rights_basis: string;
  rights_confirmed: boolean;
  owner_risk: boolean;
  owner_risk_basis: string;
  status: TemplateMediaDto['status'];
}

function fileMask(file: File): { name: string; size: number; lastModified: number } {
  return { name: file.name, size: file.size, lastModified: file.lastModified };
}

interface TemplateMediaLibraryProps {
  role: UserRole;
  /** Вызывается после загрузки/изменения/архива, чтобы редактор версии обновил список. */
  onChanged?: () => void;
}

/**
 * Owner-минимум Sprint 3.5: медиа-библиотека шаблонов.
 * Загрузка фиксированных медиа, права/подтверждение, архив, просмотр/скачивание.
 * Файл хранится в приватном S3 и выдаётся только через API; storage_key/URL в UI нет.
 */
export function TemplateMediaLibrary({ role, onChanged }: TemplateMediaLibraryProps) {
  const isOwner = role === 'owner';

  const [kindFilter, setKindFilter] = useState<KindFilter>('');
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('');
  const [items, setItems] = useState<TemplateMediaDto[] | null>(null);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [listError, setListError] = useState<UiError | null>(null);
  const [refreshNonce, setRefreshNonce] = useState(0);
  const requestSeqRef = useRef(0);

  const [uploadForm, setUploadForm] = useState<UploadFormState>(EMPTY_UPLOAD_FORM);
  const [uploadFile, setUploadFile] = useState<File | null>(null);
  const [rightsConfirmed, setRightsConfirmed] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [uploadError, setUploadError] = useState<UiError | null>(null);
  const [uploadNotice, setUploadNotice] = useState<TemplateMediaUploadResponseDto | null>(null);
  const uploadFileInputRef = useRef<HTMLInputElement>(null);
  const uploadPendingRef = useRef<{ signature: string; key: string } | null>(null);

  const [actionError, setActionError] = useState<UiError | null>(null);
  const [actionNotice, setActionNotice] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);

  const [editingId, setEditingId] = useState<string | null>(null);
  const [edit, setEdit] = useState<EditState | null>(null);
  const [editSaving, setEditSaving] = useState(false);
  const [editError, setEditError] = useState<UiError | null>(null);

  const [previewBusyId, setPreviewBusyId] = useState<string | null>(null);
  const [previewError, setPreviewError] = useState<UiError | null>(null);
  const [preview, setPreview] = useState<{ url: string; label: string; isVideo: boolean } | null>(null);

  useEffect(() => {
    if (!isOwner) {
      setItems([]);
      setLoading(false);
      setListError(null);
      return;
    }
    const seq = ++requestSeqRef.current;
    setLoading(true);
    setLoadingMore(false);
    setListError(null);
    void api
      .listTemplateMedia({
        ...(kindFilter ? { kind: kindFilter } : {}),
        ...(statusFilter ? { status: statusFilter } : {}),
        limit: PAGE_SIZE,
      })
      .then((page) => {
        if (requestSeqRef.current !== seq) return;
        setItems(page.items);
        setNextCursor(page.next_cursor);
      })
      .catch((cause: unknown) => {
        if (requestSeqRef.current !== seq) return;
        setItems([]);
        setNextCursor(null);
        setListError(toUiError(cause));
      })
      .finally(() => {
        if (requestSeqRef.current === seq) setLoading(false);
      });
  }, [isOwner, kindFilter, statusFilter, refreshNonce]);

  useEffect(() => {
    if (!preview) return;
    const url = preview.url;
    return () => URL.revokeObjectURL(url);
  }, [preview]);

  if (!isOwner) {
    return (
      <section className="panel" aria-labelledby="template-media-title">
        <h3 id="template-media-title">Медиа-библиотека шаблонов</h3>
        <div className="notice notice-info" role="status">
          <div className="notice-title">Только владелец</div>
          <div>Загрузка, права и архив фиксированных медиа доступны только владельцу.</div>
        </div>
      </section>
    );
  }

  function refreshAll(): void {
    setRefreshNonce((value) => value + 1);
  }

  async function loadMore(): Promise<void> {
    if (nextCursor === null || loadingMore) return;
    const seq = requestSeqRef.current;
    setLoadingMore(true);
    setListError(null);
    try {
      const page = await api.listTemplateMedia({
        ...(kindFilter ? { kind: kindFilter } : {}),
        ...(statusFilter ? { status: statusFilter } : {}),
        limit: PAGE_SIZE,
        cursor: nextCursor,
      });
      if (requestSeqRef.current !== seq) return;
      setItems((previous) => [...(previous ?? []), ...page.items]);
      setNextCursor(page.next_cursor);
    } catch (cause: unknown) {
      if (requestSeqRef.current !== seq) return;
      setListError(toUiError(cause));
    } finally {
      if (requestSeqRef.current === seq) setLoadingMore(false);
    }
  }

  async function handleUpload(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    if (!isOwner || uploading) return;
    setUploadError(null);
    setUploadNotice(null);
    const rights = uploadForm.rights.trim();
    const rightsBasis = uploadForm.rights_basis.trim();
    if (uploadFile === null) {
      setUploadError({ message: 'Выберите файл медиа.' });
      return;
    }
    if (rights.length === 0 || rightsBasis.length === 0) {
      setUploadError({ message: 'Укажите права и основание прав.' });
      return;
    }
    const signature = templateMediaUploadSignature({
      kind: uploadForm.kind,
      rights,
      rights_basis: rightsBasis,
      rights_confirmed: rightsConfirmed,
      file: fileMask(uploadFile),
    });
    const pending = uploadPendingRef.current;
    const key = pending && pending.signature === signature ? pending.key : newIdempotencyKey();
    uploadPendingRef.current = { signature, key };

    setUploading(true);
    try {
      const form = buildTemplateMediaUploadForm({
        file: uploadFile,
        kind: uploadForm.kind,
        rights,
        rights_basis: rightsBasis,
        rights_confirmed: rightsConfirmed,
      });
      const accepted = await api.uploadTemplateMedia(form, key);
      uploadPendingRef.current = null;
      setUploadNotice(accepted);
      setUploadForm(EMPTY_UPLOAD_FORM);
      setUploadFile(null);
      setRightsConfirmed(false);
      if (uploadFileInputRef.current) uploadFileInputRef.current.value = '';
      refreshAll();
      onChanged?.();
    } catch (cause: unknown) {
      const ui = toUiError(cause);
      if (ui.status !== undefined) uploadPendingRef.current = null;
      setUploadError(ui);
    } finally {
      setUploading(false);
    }
  }

  function openEdit(media: TemplateMediaDto): void {
    setEditingId(media.id);
    setEdit({
      rights: media.rights,
      rights_basis: media.rights_basis,
      rights_confirmed: media.rights_confirmed,
      owner_risk: media.owner_risk,
      owner_risk_basis: media.owner_risk_basis,
      status: media.status,
    });
    setEditError(null);
    setActionError(null);
    setActionNotice(null);
  }

  function updateEditField<K extends keyof EditState>(field: K, value: EditState[K]): void {
    setEdit((previous) => (previous === null ? previous : { ...previous, [field]: value }));
  }

  async function handleSaveEdit(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    if (!isOwner || editingId === null || edit === null || editSaving) return;
    setEditError(null);
    setActionError(null);
    setActionNotice(null);
    const rights = edit.rights.trim();
    const rightsBasis = edit.rights_basis.trim();
    if (rights.length === 0 || rightsBasis.length === 0) {
      setEditError({ message: 'Права и основание прав обязательны.' });
      return;
    }
    if (edit.owner_risk && edit.owner_risk_basis.trim().length === 0) {
      setEditError({ message: 'Для owner_risk нужно основание (риск/почему права не подтверждены).' });
      return;
    }
    const dto: PatchTemplateMediaDto = {
      rights,
      rights_basis: rightsBasis,
      rights_confirmed: edit.rights_confirmed,
      owner_risk: edit.owner_risk,
      ...(edit.owner_risk ? { owner_risk_basis: edit.owner_risk_basis.trim() } : {}),
      status: edit.status,
    };
    setEditSaving(true);
    try {
      const updated = await api.patchTemplateMedia(editingId, dto);
      setItems((previous) =>
        previous ? previous.map((item) => (item.id === updated.id ? updated : item)) : previous,
      );
      setActionNotice('Права/статус медиа сохранены.');
      setEditingId(null);
      setEdit(null);
      refreshAll();
      onChanged?.();
    } catch (cause: unknown) {
      setEditError(toUiError(cause));
    } finally {
      setEditSaving(false);
    }
  }

  async function handleStatus(media: TemplateMediaDto, status: TemplateMediaDto['status']): Promise<void> {
    if (!isOwner || busyId !== null) return;
    setActionError(null);
    setActionNotice(null);
    setBusyId(media.id);
    try {
      const updated = await api.patchTemplateMedia(media.id, { status });
      setItems((previous) =>
        previous ? previous.map((item) => (item.id === updated.id ? updated : item)) : previous,
      );
      setActionNotice(
        status === 'archived'
          ? 'Медиа перемещено в архив; файл не удалён, история сохранена. Новые рендеры с этим ассетом получат ошибку.'
          : 'Медиа возвращено в активные; проверьте подтверждение прав.',
      );
      refreshAll();
      onChanged?.();
    } catch (cause: unknown) {
      setActionError(toUiError(cause));
    } finally {
      setBusyId(null);
    }
  }

  async function handlePreview(media: TemplateMediaDto): Promise<void> {
    if (!isOwner || previewBusyId !== null) return;
    setPreviewError(null);
    setActionError(null);
    setPreviewBusyId(media.id);
    try {
      const blob = await api.downloadTemplateMedia(media.id);
      const url = URL.createObjectURL(blob);
      setPreview({
        url,
        label: `${templateMediaKindLabel(media.kind)} · ${media.mime} · ${media.id}`,
        isVideo: templateMediaIsVideo(media),
      });
    } catch (cause: unknown) {
      setPreviewError(toUiError(cause));
    } finally {
      setPreviewBusyId(null);
    }
  }

  async function handleDownload(media: TemplateMediaDto): Promise<void> {
    if (!isOwner || busyId !== null) return;
    setPreviewError(null);
    setActionError(null);
    setActionNotice(null);
    setBusyId(media.id);
    try {
      const blob = await api.downloadTemplateMedia(media.id);
      const url = URL.createObjectURL(blob);
      const link = window.document.createElement('a');
      link.href = url;
      link.download = `${safeFileName(`template-media-${media.kind}-${media.id.slice(0, 8)}`)}${extensionForMime(media.mime)}`;
      window.document.body.appendChild(link);
      link.click();
      link.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
      setActionNotice(`Медиа «${media.id}» скачано.`);
    } catch (cause: unknown) {
      setActionError(toUiError(cause));
    } finally {
      setBusyId(null);
    }
  }

  return (
    <section className="panel" aria-labelledby="template-media-title">
      <div className="panel-head">
        <h3 id="template-media-title">Медиа-библиотека шаблонов</h3>
        <div className="row">
          <span className="tag">owner-only</span>
          <button type="button" className="secondary" onClick={refreshAll} disabled={loading}>
            Обновить
          </button>
        </div>
      </div>
      <p className="meta">
        Фиксированные фото, видео, мемы и авторское видео. Файлы хранятся в приватном S3 и
        выдаются через API; публичных URL нет. Медиа всегда без звука. Архивирование не удаляет
        файл; используемые в версиях ассеты лучше не архивировать.
      </p>

      <h4>Загрузить медиа</h4>
      <form onSubmit={(event) => void handleUpload(event)}>
        <div className="form-grid">
          <div>
            <label htmlFor="tmedia-kind">
              Тип медиа (kind) <span className="required">*</span>
            </label>
            <select
              id="tmedia-kind"
              value={uploadForm.kind}
              disabled={uploading}
              onChange={(event) => {
                setUploadForm((previous) => ({
                  ...previous,
                  kind: event.target.value as TemplateMediaDto['kind'],
                }));
                setUploadFile(null);
                if (uploadFileInputRef.current) uploadFileInputRef.current.value = '';
              }}
            >
              {MEDIA_KINDS.map((kind) => (
                <option key={kind} value={kind}>
                  {templateMediaKindLabel(kind)} ({kind})
                </option>
              ))}
            </select>
          </div>
          <div>
            <label htmlFor="tmedia-file">
              Файл <span className="required">*</span>
            </label>
            <input
              id="tmedia-file"
              ref={uploadFileInputRef}
              type="file"
              accept={templateMediaAccept(uploadForm.kind)}
              disabled={uploading}
              onChange={(event) => setUploadFile(event.target.files?.[0] ?? null)}
            />
            <p className="meta">
              Фото: JPEG/PNG/WebP, ≤10 МБ и сторона ≤4096 px. Видео: MP4/WebM, ≤100 МБ,
              1–30 с, ≤3840×3840. Итоговые лимиты проверяет сервер.
            </p>
          </div>
          <div>
            <label htmlFor="tmedia-rights">
              Права <span className="required">*</span>
            </label>
            <input
              id="tmedia-rights"
              type="text"
              maxLength={200}
              placeholder="own / licensed / user_provided"
              disabled={uploading}
              value={uploadForm.rights}
              onChange={(event) =>
                setUploadForm((previous) => ({ ...previous, rights: event.target.value }))
              }
            />
          </div>
          <div>
            <label htmlFor="tmedia-rights-basis">
              Основание прав <span className="required">*</span>
            </label>
            <input
              id="tmedia-rights-basis"
              type="text"
              maxLength={1000}
              disabled={uploading}
              value={uploadForm.rights_basis}
              onChange={(event) =>
                setUploadForm((previous) => ({ ...previous, rights_basis: event.target.value }))
              }
            />
          </div>
        </div>
        <label className="check-line" htmlFor="tmedia-rights-confirmed">
          <input
            id="tmedia-rights-confirmed"
            type="checkbox"
            checked={rightsConfirmed}
            disabled={uploading}
            onChange={(event) => setRightsConfirmed(event.target.checked)}
          />
          <span>
            Права подтверждены. Без подтверждения файл можно загрузить, но использовать в версии
            шаблона и рендере нельзя (TEMPLATE_MEDIA_RIGHTS_REQUIRED).
          </span>
        </label>
        {uploadError ? <ErrorNotice error={uploadError} /> : null}
        {uploadNotice ? (
          <div className="notice notice-success inline-notice" role="status">
            Медиа загружено: id <code>{uploadNotice.id}</code> · kind {uploadNotice.kind} · checksum{' '}
            <code>{uploadNotice.checksum}</code> · статус{' '}
            {templateMediaStatusLabel(uploadNotice.status)} · trace_id{' '}
            <code>{uploadNotice.trace_id}</code>
          </div>
        ) : null}
        <div className="form-actions">
          <button type="submit" className="primary" disabled={uploading}>
            {uploading ? 'Загрузка…' : 'Загрузить медиа'}
          </button>
          <span className="meta">Повтор с тем же Idempotency-Key не создаёт дубль.</span>
        </div>
      </form>

      <div className="filters">
        <label htmlFor="tmedia-kind-filter">Тип</label>
        <select
          id="tmedia-kind-filter"
          value={kindFilter}
          onChange={(event) => setKindFilter(event.target.value as KindFilter)}
        >
          <option value="">Все типы</option>
          {MEDIA_KINDS.map((kind) => (
            <option key={kind} value={kind}>
              {templateMediaKindLabel(kind)}
            </option>
          ))}
        </select>
        <label htmlFor="tmedia-status-filter">Статус</label>
        <select
          id="tmedia-status-filter"
          value={statusFilter}
          onChange={(event) => setStatusFilter(event.target.value as StatusFilter)}
        >
          <option value="">Все статусы</option>
          <option value="active">Активные</option>
          <option value="archived">В архиве</option>
        </select>
      </div>

      {listError ? (
        <ErrorNotice error={listError}>
          <button type="button" className="secondary" onClick={refreshAll} disabled={loading}>
            Повторить
          </button>
        </ErrorNotice>
      ) : null}
      {actionError ? <ErrorNotice error={actionError} /> : null}
      {actionNotice ? (
        <div className="notice notice-success inline-notice" role="status">
          {actionNotice}
        </div>
      ) : null}
      {previewError ? <ErrorNotice error={previewError} /> : null}

      {items === null && listError === null ? (
        <p className="meta">Загрузка медиа-библиотеки…</p>
      ) : null}
      {items !== null && items.length === 0 && listError === null ? (
        <p className="meta">
          Медиа нет. Загрузите фиксированные фото/видео/мемы/авторское видео для шаблонов 4 типов.
        </p>
      ) : null}

      <div className="stack">
        {(items ?? []).map((media) => {
          const confirmed = templateMediaRightsConfirmed(media);
          const isEditing = editingId === media.id;
          return (
            <article key={media.id} className="media-card">
              <div className="row">
                <strong>{templateMediaKindLabel(media.kind)}</strong>
                <span className={`status status-${media.status}`}>
                  {templateMediaStatusLabel(media.status)}
                </span>
                {confirmed ? (
                  <span className="tag">права подтверждены</span>
                ) : (
                  <span className="tag">права не подтверждены</span>
                )}
                {media.owner_risk ? <span className="tag">owner_risk</span> : null}
                {media.status === 'active' && (confirmed || media.owner_risk) ? (
                  <span className="tag">можно использовать</span>
                ) : null}
              </div>
              <div className="meta">
                {media.mime} · {formatBytes(media.size)} ·{' '}
                {media.width !== null && media.height !== null
                  ? `${media.width}×${media.height}`
                  : 'размеры —'}
                {media.duration_sec !== null ? ` · ${media.duration_sec} с` : ''} · checksum:{' '}
                <code>{media.checksum}</code>
              </div>
              <div className="meta">
                id: <code>{media.id}</code> · создан {formatDateTime(media.created_at)} · обновлён{' '}
                {formatDateTime(media.updated_at)}
              </div>
              <div className="meta">
                Права: {rightsLabel(media.rights)} · основание: {media.rights_basis || '—'}
              </div>
              {media.owner_risk ? (
                <div className="meta">
                  owner_risk: {media.owner_risk_basis || '—'}
                  {media.owner_risk_at ? ` · ${formatDateTime(media.owner_risk_at)}` : ''}
                </div>
              ) : null}
              {media.description ? <div className="meta">Описание: {media.description}</div> : null}
              {media.mood.length > 0 ? (
                <div className="meta">Оттенки (mood, вручную): {media.mood.join(', ')}</div>
              ) : null}
              {media.source ? <div className="meta">Источник: {media.source}</div> : null}
              {media.attribution ? (
                <div className="meta">Атрибуция: {media.attribution}</div>
              ) : null}
              {media.screening_notes ? (
                <div className="meta">Проверка: {media.screening_notes}</div>
              ) : null}

              <div className="row">
                <button
                  type="button"
                  className="secondary"
                  disabled={previewBusyId !== null}
                  onClick={() => void handlePreview(media)}
                >
                  {previewBusyId === media.id ? 'Загрузка…' : 'Просмотреть'}
                </button>
                <button
                  type="button"
                  className="secondary"
                  disabled={busyId !== null}
                  onClick={() => void handleDownload(media)}
                >
                  {busyId === media.id ? '…' : 'Скачать'}
                </button>
                <button
                  type="button"
                  className={isEditing ? 'primary' : 'secondary'}
                  disabled={editSaving}
                  onClick={() => (isEditing ? setEditingId(null) : openEdit(media))}
                >
                  {isEditing ? 'Скрыть права' : 'Права и статус'}
                </button>
                {media.status === 'active' ? (
                  <button
                    type="button"
                    className="secondary"
                    disabled={busyId !== null}
                    onClick={() => void handleStatus(media, 'archived')}
                  >
                    В архив
                  </button>
                ) : (
                  <button
                    type="button"
                    className="secondary"
                    disabled={busyId !== null}
                    onClick={() => void handleStatus(media, 'active')}
                  >
                    Вернуть в работу
                  </button>
                )}
              </div>

              {isEditing && edit !== null && editingId === media.id ? (
                <form className="media-edit" onSubmit={(event) => void handleSaveEdit(event)}>
                  <h4>Права и статус медиа</h4>
                  {editError ? <ErrorNotice error={editError} /> : null}
                  <div className="form-grid">
                    <div>
                      <label htmlFor={`tmedia-edit-rights-${media.id}`}>Права</label>
                      <input
                        id={`tmedia-edit-rights-${media.id}`}
                        type="text"
                        maxLength={200}
                        value={edit.rights}
                        onChange={(event) => updateEditField('rights', event.target.value)}
                      />
                    </div>
                    <div>
                      <label htmlFor={`tmedia-edit-basis-${media.id}`}>Основание прав</label>
                      <input
                        id={`tmedia-edit-basis-${media.id}`}
                        type="text"
                        maxLength={1000}
                        value={edit.rights_basis}
                        onChange={(event) => updateEditField('rights_basis', event.target.value)}
                      />
                    </div>
                    <div>
                      <label htmlFor={`tmedia-edit-status-${media.id}`}>Статус</label>
                      <select
                        id={`tmedia-edit-status-${media.id}`}
                        value={edit.status}
                        onChange={(event) =>
                          updateEditField('status', event.target.value as TemplateMediaDto['status'])
                        }
                      >
                        <option value="active">Активен</option>
                        <option value="archived">В архиве</option>
                      </select>
                    </div>
                  </div>
                  <label className="check-line" htmlFor={`tmedia-edit-confirmed-${media.id}`}>
                    <input
                      id={`tmedia-edit-confirmed-${media.id}`}
                      type="checkbox"
                      checked={edit.rights_confirmed}
                      onChange={(event) =>
                        updateEditField('rights_confirmed', event.target.checked)
                      }
                    />
                    <span>Права подтверждены владельцем</span>
                  </label>
                  <label className="check-line" htmlFor={`tmedia-edit-owner-risk-${media.id}`}>
                    <input
                      id={`tmedia-edit-owner-risk-${media.id}`}
                      type="checkbox"
                      checked={edit.owner_risk}
                      onChange={(event) => updateEditField('owner_risk', event.target.checked)}
                    />
                    <span>owner_risk — принятый риск владельца (не подтверждение прав)</span>
                  </label>
                  {edit.owner_risk ? (
                    <div>
                      <label htmlFor={`tmedia-edit-owner-risk-basis-${media.id}`}>
                        Основание owner_risk (кто/когда/аудит фиксируются автоматически)
                      </label>
                      <input
                        id={`tmedia-edit-owner-risk-basis-${media.id}`}
                        type="text"
                        maxLength={1000}
                        value={edit.owner_risk_basis}
                        onChange={(event) => updateEditField('owner_risk_basis', event.target.value)}
                      />
                    </div>
                  ) : null}
                  <div className="form-actions">
                    <button type="submit" className="primary" disabled={editSaving}>
                      {editSaving ? 'Сохранение…' : 'Сохранить'}
                    </button>
                    <button
                      type="button"
                      className="secondary"
                      disabled={editSaving}
                      onClick={() => {
                        setEditingId(null);
                        setEdit(null);
                        setEditError(null);
                      }}
                    >
                      Отмена
                    </button>
                  </div>
                </form>
              ) : null}
            </article>
          );
        })}
      </div>

      {nextCursor !== null ? (
        <div className="row">
          <button
            type="button"
            className="secondary"
            disabled={loadingMore}
            onClick={() => void loadMore()}
          >
            {loadingMore ? 'Загрузка…' : 'Показать ещё'}
          </button>
        </div>
      ) : null}

      {preview ? (
        <div className="preview-block">
          <h4>Просмотр медиа</h4>
          <p className="meta">{preview.label}</p>
          {preview.isVideo ? (
            <video className="video-preview" controls src={preview.url}>
              Ваш браузер не поддерживает предпросмотр видео.
            </video>
          ) : (
            <img className="media-preview" src={preview.url} alt="Просмотр фиксированного медиа" />
          )}
          <div className="row">
            <button type="button" className="secondary" onClick={() => setPreview(null)}>
              Закрыть просмотр
            </button>
          </div>
        </div>
      ) : null}

      <p className="meta">
        Удаление медиа не предусмотрено: только архив. Замена медиа — новый ассет и/или новая
        версия шаблона; уже зафиксированные версии и черновики не меняются.
      </p>
    </section>
  );
}
