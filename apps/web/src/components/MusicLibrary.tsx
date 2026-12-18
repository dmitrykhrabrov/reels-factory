import { useEffect, useRef, useState, type ChangeEvent, type FormEvent } from 'react';
import type {
  MusicTrackDto,
  MusicUploadResponseDto,
  PatchMusicTrackDto,
} from '@reels/api-client';
import { api } from '../lib/api';
import { toUiError, type UiError } from '../lib/errors';
import {
  asNonEmptyString,
  formatBytes,
  formatDateTime,
} from '../lib/format';
import { newIdempotencyKey } from '../lib/idempotency';
import {
  buildMusicUploadForm,
  musicStatusLabel,
  musicUploadSignature,
  rightsLabel,
} from '../lib/media';
import type { UserRole } from '../lib/types';
import { ErrorNotice } from './ErrorNotice';

const PAGE_SIZE = 20;

interface UploadFormState {
  title: string;
  artist: string;
  mood: string;
  rights: string;
  rights_basis: string;
}

const EMPTY_UPLOAD_FORM: UploadFormState = {
  title: '',
  artist: '',
  mood: '',
  rights: 'user_provided',
  rights_basis: '',
};

interface EditState {
  title: string;
  artist: string;
  mood: string;
  rights: string;
  rights_basis: string;
  rights_confirmed: boolean;
  status: MusicTrackDto['status'];
}

function fileMask(file: File): { name: string; size: number; lastModified: number } {
  return { name: file.name, size: file.size, lastModified: file.lastModified };
}

function extensionForMime(mime: string): string {
  const normalized = mime.toLowerCase();
  if (normalized.includes('mpeg') || normalized.includes('mp3')) return '.mp3';
  if (normalized.includes('wav')) return '.wav';
  if (normalized.includes('ogg')) return '.ogg';
  if (normalized.includes('mp4') || normalized.includes('m4a') || normalized.includes('aac')) {
    return '.m4a';
  }
  if (normalized.includes('flac')) return '.flac';
  return '.bin';
}

function safeFileName(title: string): string {
  const cleaned = title.replace(/[\\/:*?"<>|]/g, '_').trim();
  return cleaned.length > 0 ? cleaned : 'track';
}

interface MusicLibraryProps {
  role: UserRole;
}

export function MusicLibrary({ role }: MusicLibraryProps) {
  const isOwner = role === 'owner';

  const [statusFilter, setStatusFilter] = useState<'' | MusicTrackDto['status']>('');
  const [items, setItems] = useState<MusicTrackDto[] | null>(null);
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
  const [uploadNotice, setUploadNotice] = useState<MusicUploadResponseDto | null>(null);
  const uploadFileInputRef = useRef<HTMLInputElement>(null);
  const uploadPendingRef = useRef<{ signature: string; key: string } | null>(null);

  const [actionError, setActionError] = useState<UiError | null>(null);
  const [actionNotice, setActionNotice] = useState<string | null>(null);
  const [archiveConfirmId, setArchiveConfirmId] = useState<string | null>(null);
  const [archivingId, setArchivingId] = useState<string | null>(null);
  const [downloadingId, setDownloadingId] = useState<string | null>(null);

  const [editingId, setEditingId] = useState<string | null>(null);
  const [edit, setEdit] = useState<EditState | null>(null);
  const [editSaving, setEditSaving] = useState(false);
  const [editError, setEditError] = useState<UiError | null>(null);

  const [previewBusyId, setPreviewBusyId] = useState<string | null>(null);
  const [previewError, setPreviewError] = useState<UiError | null>(null);
  const [preview, setPreview] = useState<{ url: string; label: string } | null>(null);

  useEffect(() => {
    const seq = ++requestSeqRef.current;
    setLoading(true);
    setLoadingMore(false);
    setListError(null);
    void api
      .listMusicTracks({
        status: isOwner && statusFilter !== '' ? statusFilter : undefined,
        limit: PAGE_SIZE,
      })
      .then((page) => {
        if (requestSeqRef.current !== seq) return;
        setItems(page.items);
        setNextCursor(asNonEmptyString(page.next_cursor));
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
  }, [isOwner, statusFilter, refreshNonce]);

  useEffect(() => {
    if (!preview) return;
    const url = preview.url;
    return () => URL.revokeObjectURL(url);
  }, [preview]);

  async function loadMore(): Promise<void> {
    if (nextCursor === null || loadingMore) return;
    const seq = requestSeqRef.current;
    setLoadingMore(true);
    setListError(null);
    try {
      const page = await api.listMusicTracks({
        status: isOwner && statusFilter !== '' ? statusFilter : undefined,
        limit: PAGE_SIZE,
        cursor: nextCursor,
      });
      if (requestSeqRef.current !== seq) return;
      setItems((previous) => [...(previous ?? []), ...page.items]);
      setNextCursor(asNonEmptyString(page.next_cursor));
    } catch (cause: unknown) {
      if (requestSeqRef.current !== seq) return;
      setListError(toUiError(cause));
    } finally {
      if (requestSeqRef.current === seq) setLoadingMore(false);
    }
  }

  function refreshAll(): void {
    setRefreshNonce((value) => value + 1);
  }

  function updateUploadField(field: keyof UploadFormState, value: string): void {
    setUploadForm((previous) => ({ ...previous, [field]: value }));
  }

  async function handleUpload(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    if (!isOwner || uploading) return;
    setUploadError(null);
    setUploadNotice(null);

    const title = uploadForm.title.trim();
    const rights = uploadForm.rights.trim();
    const rightsBasis = uploadForm.rights_basis.trim();
    if (uploadFile === null) {
      setUploadError({ message: 'Выберите аудиофайл трека.' });
      return;
    }
    if (!rightsConfirmed) {
      setUploadError({ message: 'Подтвердите права на использование трека.' });
      return;
    }
    if (title.length === 0 || rights.length === 0 || rightsBasis.length === 0) {
      setUploadError({ message: 'Заполните название, права и основание прав.' });
      return;
    }

    const signature = musicUploadSignature({
      title,
      artist: uploadForm.artist.trim(),
      mood: uploadForm.mood.trim(),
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
      const form = buildMusicUploadForm({
        file: uploadFile,
        title,
        artist: uploadForm.artist,
        mood: uploadForm.mood,
        rights,
        rights_basis: rightsBasis,
        rights_confirmed: rightsConfirmed,
      });
      const accepted = await api.uploadMusicTrack(form, key);
      uploadPendingRef.current = null;
      setUploadNotice(accepted);
      setUploadForm(EMPTY_UPLOAD_FORM);
      setUploadFile(null);
      setRightsConfirmed(false);
      if (uploadFileInputRef.current) uploadFileInputRef.current.value = '';
      refreshAll();
    } catch (cause: unknown) {
      const ui = toUiError(cause);
      if (ui.status !== undefined) uploadPendingRef.current = null;
      setUploadError(ui);
    } finally {
      setUploading(false);
    }
  }

  function openEdit(track: MusicTrackDto): void {
    setEditingId(track.id);
    setEdit({
      title: track.title,
      artist: track.artist ?? '',
      mood: track.mood ?? '',
      rights: track.rights,
      rights_basis: track.rights_basis,
      rights_confirmed: track.rights_confirmed,
      status: track.status,
    });
    setEditError(null);
    setArchiveConfirmId(null);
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
    const title = edit.title.trim();
    const rights = edit.rights.trim();
    const rightsBasis = edit.rights_basis.trim();
    if (title.length === 0 || rights.length === 0 || rightsBasis.length === 0) {
      setEditError({ message: 'Название, права и основание прав обязательны.' });
      return;
    }
    const dto: PatchMusicTrackDto = {
      title,
      artist: edit.artist.trim(),
      mood: edit.mood.trim(),
      rights,
      rights_basis: rightsBasis,
      rights_confirmed: edit.rights_confirmed,
      status: edit.status,
    };
    setEditSaving(true);
    try {
      const updated = await api.patchMusicTrack(editingId, dto);
      setItems((previous) =>
        previous ? previous.map((item) => (item.id === updated.id ? updated : item)) : previous,
      );
      setActionNotice('Метаданные и права трека сохранены.');
      setEditingId(null);
      setEdit(null);
      refreshAll();
    } catch (cause: unknown) {
      setEditError(toUiError(cause));
    } finally {
      setEditSaving(false);
    }
  }

  async function handleArchive(trackId: string): Promise<void> {
    if (!isOwner || archivingId !== null) return;
    setActionError(null);
    setActionNotice(null);
    setArchivingId(trackId);
    try {
      const archived = await api.archiveMusicTrack(trackId);
      setItems((previous) =>
        previous ? previous.map((item) => (item.id === archived.id ? archived : item)) : previous,
      );
      setActionNotice('Трек перемещён в архив; файл и история сохранены.');
      setArchiveConfirmId(null);
      refreshAll();
    } catch (cause: unknown) {
      setActionError(toUiError(cause));
    } finally {
      setArchivingId(null);
    }
  }

  async function handleDownload(track: MusicTrackDto): Promise<void> {
    if (!isOwner || downloadingId !== null) return;
    setActionError(null);
    setActionNotice(null);
    setDownloadingId(track.id);
    try {
      const blob = await api.downloadMusicTrack(track.id);
      const url = URL.createObjectURL(blob);
      const link = window.document.createElement('a');
      link.href = url;
      link.download = `${safeFileName(track.title)}${extensionForMime(track.mime)}`;
      window.document.body.appendChild(link);
      link.click();
      link.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
      setActionNotice(`Трек «${track.title}» скачан.`);
    } catch (cause: unknown) {
      setActionError(toUiError(cause));
    } finally {
      setDownloadingId(null);
    }
  }

  async function handlePreview(track: MusicTrackDto): Promise<void> {
    if (!isOwner || previewBusyId !== null) return;
    setPreviewError(null);
    setPreviewBusyId(track.id);
    try {
      const blob = await api.downloadMusicTrack(track.id);
      const url = URL.createObjectURL(blob);
      setPreview({ url, label: track.title });
    } catch (cause: unknown) {
      setPreviewError(toUiError(cause));
    } finally {
      setPreviewBusyId(null);
    }
  }

  return (
    <>
      <div className="page-head">
        <div className="row">
          <h2>Музыка</h2>
          <span className="tag">библиотека треков</span>
        </div>
        <button type="button" className="secondary" disabled={loading} onClick={refreshAll}>
          Обновить
        </button>
      </div>

      {isOwner ? (
        <p className="meta">
          Загрузка, метаданные, права, архив и скачивание — только владелец. Файл хранится в
          приватном S3/MinIO; публичных ссылок нет. Автор выбирает активный трек при рендере
          черновика; замена трека создаёт новую версию.
        </p>
      ) : (
        <div className="notice notice-info" role="status">
          <div className="notice-title">Только просмотр</div>
          <div>
            Управление музыкальной библиотекой доступно только владельцу. Вам доступны активные
            треки; выбор трека выполняется при рендере черновика.
          </div>
        </div>
      )}

      {actionError ? <ErrorNotice error={actionError} /> : null}
      {actionNotice ? (
        <div className="notice notice-success inline-notice" role="status">
          {actionNotice}
        </div>
      ) : null}

      {isOwner ? (
        <section className="panel" aria-labelledby="music-upload-title">
          <h3 id="music-upload-title">Загрузить трек</h3>
          {uploadNotice ? (
            <div className="notice notice-success inline-notice" role="status">
              Трек принят: track_id: <code>{uploadNotice.track_id}</code> · статус{' '}
              {musicStatusLabel(uploadNotice.status)} · trace_id:{' '}
              <code>{uploadNotice.trace_id}</code>
            </div>
          ) : null}
          {uploadError ? <ErrorNotice error={uploadError} /> : null}
          <form onSubmit={(event) => void handleUpload(event)}>
            <label htmlFor="music-file">
              Аудиофайл <span className="required">*</span>
            </label>
            <input
              id="music-file"
              ref={uploadFileInputRef}
              type="file"
              accept="audio/*"
              onChange={(event: ChangeEvent<HTMLInputElement>) => {
                setUploadFile(event.target.files?.[0] ?? null);
                setUploadError(null);
              }}
            />
            <p className="meta">
              Тип и размер проверяются сервером (MUSIC_ALLOWED_MIME/MUSIC_MAX_FILE_BYTES), ffprobe
              проверяет наличие аудиодорожки.
            </p>
            <div className="form-grid">
              <div>
                <label htmlFor="music-title">
                  Название <span className="required">*</span>
                </label>
                <input
                  id="music-title"
                  type="text"
                  maxLength={200}
                  value={uploadForm.title}
                  onChange={(event) => updateUploadField('title', event.target.value)}
                />
              </div>
              <div>
                <label htmlFor="music-artist">Исполнитель</label>
                <input
                  id="music-artist"
                  type="text"
                  maxLength={200}
                  value={uploadForm.artist}
                  onChange={(event) => updateUploadField('artist', event.target.value)}
                />
              </div>
              <div>
                <label htmlFor="music-mood">Настроение</label>
                <input
                  id="music-mood"
                  type="text"
                  maxLength={100}
                  value={uploadForm.mood}
                  onChange={(event) => updateUploadField('mood', event.target.value)}
                />
              </div>
              <div>
                <label htmlFor="music-rights">
                  Права <span className="required">*</span>
                </label>
                <input
                  id="music-rights"
                  type="text"
                  maxLength={500}
                  placeholder="user_provided"
                  value={uploadForm.rights}
                  onChange={(event) => updateUploadField('rights', event.target.value)}
                />
              </div>
            </div>
            <label htmlFor="music-rights-basis">
              Основание прав <span className="required">*</span>
            </label>
            <input
              id="music-rights-basis"
              type="text"
              maxLength={1000}
              value={uploadForm.rights_basis}
              onChange={(event) => updateUploadField('rights_basis', event.target.value)}
            />
            <label className="check-line" htmlFor="music-rights-confirmed">
              <input
                id="music-rights-confirmed"
                type="checkbox"
                checked={rightsConfirmed}
                onChange={(event) => setRightsConfirmed(event.target.checked)}
              />
              <span>Права на трек подтверждены; ответственность за права — на пользователе</span>
            </label>
            <p className="meta">
              Сервис не ищет и не скачивает трендовую музыку; автопубликации нет. Без
              подтверждённых прав трек не активируется.
            </p>
            <div className="form-actions">
              <button type="submit" className="primary" disabled={uploading}>
                {uploading ? 'Загрузка…' : 'Загрузить трек'}
              </button>
            </div>
          </form>
        </section>
      ) : null}

      <section className="panel" aria-labelledby="music-list-title">
        <div className="panel-head">
          <h3 id="music-list-title">Треки</h3>
        </div>
        {isOwner ? (
          <div className="filters">
            <label htmlFor="music-status-filter">Статус</label>
            <select
              id="music-status-filter"
              value={statusFilter}
              onChange={(event) =>
                setStatusFilter(event.target.value as '' | MusicTrackDto['status'])
              }
            >
              <option value="">Все статусы</option>
              <option value="active">Активен</option>
              <option value="archived">В архиве</option>
            </select>
          </div>
        ) : null}

        {listError ? (
          <ErrorNotice error={listError}>
            <button type="button" className="secondary" onClick={refreshAll} disabled={loading}>
              Повторить
            </button>
          </ErrorNotice>
        ) : null}
        {items === null && listError === null ? <p className="meta">Загрузка треков…</p> : null}
        {items !== null && items.length === 0 && listError === null ? (
          <p className="meta">
            {isOwner
              ? 'Треков пока нет. Загрузите первый трек.'
              : 'Активных треков пока нет.'}
          </p>
        ) : null}

        <ul className="job-list">
          {(items ?? []).map((track) => {
            const editing = editingId === track.id;
            return (
              <li key={track.id}>
                <article className="job-item">
                  <div className="job-item-head">
                    <strong>{track.title}</strong>
                    <span className={`status status-${track.status}`}>
                      {musicStatusLabel(track.status)}
                    </span>
                    {track.artist ? <span className="meta">{track.artist}</span> : null}
                  </div>
                  <span className="meta">
                    Настроение: {track.mood ?? '—'} · длительность:{' '}
                    {track.duration_sec !== null ? `${track.duration_sec} с` : '—'} · {track.mime}{' '}
                    · {formatBytes(track.size)}
                  </span>
                  <span className="meta">
                    Права: {rightsLabel(track.rights)}
                    {track.rights_basis ? ` (${track.rights_basis})` : ''} ·{' '}
                    {track.rights_confirmed ? 'подтверждены' : 'не подтверждены'}
                  </span>
                  <span className="meta">
                    checksum: <code>{track.checksum}</code>
                  </span>
                  <span className="meta">
                    Создан: {formatDateTime(track.created_at)} · обновлён:{' '}
                    {formatDateTime(track.updated_at)} · id: <code>{track.id}</code>
                  </span>

                  {isOwner ? (
                    <div className="row">
                      <button
                        type="button"
                        className="secondary"
                        disabled={previewBusyId !== null}
                        onClick={() => void handlePreview(track)}
                      >
                        {previewBusyId === track.id ? 'Загрузка…' : 'Предпросмотр'}
                      </button>
                      <button
                        type="button"
                        className="secondary"
                        disabled={downloadingId !== null}
                        onClick={() => void handleDownload(track)}
                      >
                        {downloadingId === track.id ? 'Скачивание…' : 'Скачать'}
                      </button>
                      <button
                        type="button"
                        className="secondary"
                        onClick={() => {
                          if (editing) {
                            setEditingId(null);
                            setEdit(null);
                          } else {
                            openEdit(track);
                          }
                        }}
                      >
                        {editing ? 'Скрыть форму' : 'Редактировать'}
                      </button>
                      {track.status === 'active' ? (
                        <button
                          type="button"
                          className="secondary"
                          disabled={archivingId !== null}
                          onClick={() => setArchiveConfirmId(track.id)}
                        >
                          В архив
                        </button>
                      ) : null}
                    </div>
                  ) : null}

                  {isOwner && archiveConfirmId === track.id ? (
                    <div className="inline-confirm" role="group" aria-label="Подтверждение архива">
                      <p>
                        Архивировать трек «{track.title}»? Он перестанет выбираться для новых
                        рендеров; файл и история сохранятся.
                      </p>
                      <div className="row">
                        <button
                          type="button"
                          className="primary"
                          disabled={archivingId !== null}
                          onClick={() => void handleArchive(track.id)}
                        >
                          Да, в архив
                        </button>
                        <button
                          type="button"
                          className="secondary"
                          onClick={() => setArchiveConfirmId(null)}
                        >
                          Отмена
                        </button>
                      </div>
                    </div>
                  ) : null}

                  {isOwner && editing && edit ? (
                    <form
                      className="edit-form"
                      onSubmit={(event) => void handleSaveEdit(event)}
                    >
                      <h4>Метаданные, права и статус</h4>
                      {editError ? <ErrorNotice error={editError} /> : null}
                      <div className="form-grid">
                        <div>
                          <label htmlFor={`music-edit-title-${track.id}`}>Название</label>
                          <input
                            id={`music-edit-title-${track.id}`}
                            type="text"
                            maxLength={200}
                            value={edit.title}
                            onChange={(event) => updateEditField('title', event.target.value)}
                          />
                        </div>
                        <div>
                          <label htmlFor={`music-edit-artist-${track.id}`}>Исполнитель</label>
                          <input
                            id={`music-edit-artist-${track.id}`}
                            type="text"
                            maxLength={200}
                            value={edit.artist}
                            onChange={(event) => updateEditField('artist', event.target.value)}
                          />
                        </div>
                        <div>
                          <label htmlFor={`music-edit-mood-${track.id}`}>Настроение</label>
                          <input
                            id={`music-edit-mood-${track.id}`}
                            type="text"
                            maxLength={100}
                            value={edit.mood}
                            onChange={(event) => updateEditField('mood', event.target.value)}
                          />
                        </div>
                        <div>
                          <label htmlFor={`music-edit-rights-${track.id}`}>Права</label>
                          <input
                            id={`music-edit-rights-${track.id}`}
                            type="text"
                            maxLength={500}
                            value={edit.rights}
                            onChange={(event) => updateEditField('rights', event.target.value)}
                          />
                        </div>
                      </div>
                      <label htmlFor={`music-edit-basis-${track.id}`}>Основание прав</label>
                      <input
                        id={`music-edit-basis-${track.id}`}
                        type="text"
                        maxLength={1000}
                        value={edit.rights_basis}
                        onChange={(event) =>
                          updateEditField('rights_basis', event.target.value)
                        }
                      />
                      <label
                        className="check-line"
                        htmlFor={`music-edit-confirmed-${track.id}`}
                      >
                        <input
                          id={`music-edit-confirmed-${track.id}`}
                          type="checkbox"
                          checked={edit.rights_confirmed}
                          onChange={(event) =>
                            updateEditField('rights_confirmed', event.target.checked)
                          }
                        />
                        <span>Права подтверждены</span>
                      </label>
                      <label htmlFor={`music-edit-status-${track.id}`}>Статус</label>
                      <select
                        id={`music-edit-status-${track.id}`}
                        value={edit.status}
                        onChange={(event) =>
                          updateEditField(
                            'status',
                            event.target.value as MusicTrackDto['status'],
                          )
                        }
                      >
                        <option value="active">Активен</option>
                        <option value="archived">В архиве</option>
                      </select>
                      <div className="form-actions">
                        <button type="submit" className="primary" disabled={editSaving}>
                          {editSaving ? 'Сохранение…' : 'Сохранить'}
                        </button>
                      </div>
                    </form>
                  ) : null}
                </article>
              </li>
            );
          })}
        </ul>

        {nextCursor !== null ? (
          <button
            type="button"
            className="secondary"
            disabled={loadingMore}
            onClick={() => void loadMore()}
          >
            {loadingMore ? 'Загрузка…' : 'Показать ещё'}
          </button>
        ) : null}
      </section>

      {previewError ? <ErrorNotice error={previewError} /> : null}
      {preview ? (
        <section className="panel" aria-labelledby="music-preview-title">
          <div className="panel-head">
            <h3 id="music-preview-title">Предпросмотр: {preview.label}</h3>
            <button type="button" className="secondary" onClick={() => setPreview(null)}>
              Закрыть
            </button>
          </div>
          <audio controls src={preview.url}>
            Ваш браузер не поддерживает предпросмотр аудио.
          </audio>
        </section>
      ) : null}
    </>
  );
}
