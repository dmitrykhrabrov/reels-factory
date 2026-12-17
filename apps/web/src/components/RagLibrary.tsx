import { useEffect, useRef, useState, type ChangeEvent, type FormEvent } from 'react';
import { RAG_DOCUMENT_STATUSES } from '@reels/contracts';
import {
  buildRagUploadForm,
  type PatchRagDocumentDto,
  type RagUploadAcceptedDto,
} from '@reels/api-client';
import { api } from '../lib/api';
import { toUiError, type UiError } from '../lib/errors';
import {
  asNonEmptyString,
  formatBytes,
  formatDateTime,
  ragStatusLabel,
} from '../lib/format';
import { newIdempotencyKey } from '../lib/idempotency';
import type { RagDocument, RagDocumentStatus, RagDocumentVersion, UserRole } from '../lib/types';
import { ErrorNotice } from './ErrorNotice';

const PAGE_SIZE = 20;

interface UploadFormState {
  title: string;
  author: string;
  language: string;
  version: string;
  rights_basis: string;
  tags: string;
}

const EMPTY_UPLOAD_FORM: UploadFormState = {
  title: '',
  author: '',
  language: 'ru',
  version: '1',
  rights_basis: '',
  tags: '',
};

interface EditState {
  title: string;
  author: string;
  language: string;
  rights_basis: string;
  tags: string;
  rights_confirmed: boolean;
  no_personal_data: boolean;
}

function parseTags(value: string): string[] {
  return value
    .split(',')
    .map((tag) => tag.trim())
    .filter((tag) => tag.length > 0);
}

function maskFileInfo(file: File): { name: string; size: number; lastModified: number } {
  return { name: file.name, size: file.size, lastModified: file.lastModified };
}

interface RagLibraryProps {
  role: UserRole;
}

export function RagLibrary({ role }: RagLibraryProps) {
  const isOwner = role === 'owner';

  const [statusFilter, setStatusFilter] = useState<RagDocumentStatus | ''>('');
  const [items, setItems] = useState<RagDocument[]>([]);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [listError, setListError] = useState<UiError | null>(null);
  const [refreshNonce, setRefreshNonce] = useState(0);

  const [uploadForm, setUploadForm] = useState<UploadFormState>(EMPTY_UPLOAD_FORM);
  const [uploadFile, setUploadFile] = useState<File | null>(null);
  const [rightsConfirmed, setRightsConfirmed] = useState(false);
  const [noPersonalData, setNoPersonalData] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [uploadError, setUploadError] = useState<UiError | null>(null);
  const [uploadNotice, setUploadNotice] = useState<RagUploadAcceptedDto | null>(null);

  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [detail, setDetail] = useState<RagDocument | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailError, setDetailError] = useState<UiError | null>(null);
  const [detailNonce, setDetailNonce] = useState(0);

  const [actionError, setActionError] = useState<UiError | null>(null);
  const [actionNotice, setActionNotice] = useState<string | null>(null);
  const [reindexingId, setReindexingId] = useState<string | null>(null);
  const [reindexAllBusy, setReindexAllBusy] = useState(false);
  const [archivingId, setArchivingId] = useState<string | null>(null);
  const [archiveConfirmId, setArchiveConfirmId] = useState<string | null>(null);
  const [downloadingId, setDownloadingId] = useState<string | null>(null);

  const [editOpen, setEditOpen] = useState(false);
  const [edit, setEdit] = useState<EditState | null>(null);
  const [editSaving, setEditSaving] = useState(false);
  const [editError, setEditError] = useState<UiError | null>(null);
  const [editNotice, setEditNotice] = useState<string | null>(null);

  const [versionFile, setVersionFile] = useState<File | null>(null);
  const [versionValue, setVersionValue] = useState('');
  const [versionBusy, setVersionBusy] = useState(false);
  const [versionError, setVersionError] = useState<UiError | null>(null);
  const [versionNotice, setVersionNotice] = useState<RagUploadAcceptedDto | null>(null);

  const requestSeqRef = useRef(0);
  const uploadPendingRef = useRef<{ signature: string; key: string } | null>(null);
  const uploadFileInputRef = useRef<HTMLInputElement>(null);
  const versionFileInputRef = useRef<HTMLInputElement>(null);
  const versionPendingRef = useRef<{ signature: string; key: string } | null>(null);

  useEffect(() => {
    const seq = ++requestSeqRef.current;
    setLoading(true);
    setLoadingMore(false);
    setListError(null);
    void api
      .listRagDocuments({
        status: statusFilter === '' ? undefined : statusFilter,
        limit: PAGE_SIZE,
      })
      .then((page) => {
        if (requestSeqRef.current !== seq) return;
        setItems(page.items);
        setNextCursor(asNonEmptyString(page.next_cursor));
      })
      .catch((error: unknown) => {
        if (requestSeqRef.current !== seq) return;
        setItems([]);
        setNextCursor(null);
        setListError(toUiError(error));
      })
      .finally(() => {
        if (requestSeqRef.current === seq) setLoading(false);
      });
  }, [statusFilter, refreshNonce]);

  const hasActiveIndexing = items.some(
    (item) => item.status === 'uploaded' || item.status === 'indexing',
  );

  useEffect(() => {
    if (!hasActiveIndexing) return;
    const timer = window.setTimeout(() => setRefreshNonce((value) => value + 1), 3000);
    return () => window.clearTimeout(timer);
  }, [hasActiveIndexing, refreshNonce]);

  const selectedListStatus = selectedId
    ? items.find((item) => item.id === selectedId)?.status
    : undefined;

  useEffect(() => {
    // Смена выбранного документа: локальные формы и уведомления не переносим.
    setEditOpen(false);
    setEdit(null);
    setEditError(null);
    setEditNotice(null);
    setVersionFile(null);
    setVersionValue('');
    setVersionError(null);
    setVersionNotice(null);
    setArchiveConfirmId(null);
  }, [selectedId]);

  useEffect(() => {
    if (selectedId === null) {
      setDetail(null);
      setDetailError(null);
      setDetailLoading(false);
      return;
    }

    let cancelled = false;
    setDetail((previous) => (previous && previous.id === selectedId ? previous : null));
    setDetailLoading(true);
    setDetailError(null);
    void api
      .getRagDocument(selectedId)
      .then((document) => {
        if (cancelled) return;
        setDetail(document);
      })
      .catch((error: unknown) => {
        if (!cancelled) setDetailError(toUiError(error));
      })
      .finally(() => {
        if (!cancelled) setDetailLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [selectedId, detailNonce, selectedListStatus]);

  async function loadMore(): Promise<void> {
    if (nextCursor === null || loadingMore) return;
    const seq = requestSeqRef.current;
    setLoadingMore(true);
    setListError(null);
    try {
      const page = await api.listRagDocuments({
        status: statusFilter === '' ? undefined : statusFilter,
        limit: PAGE_SIZE,
        cursor: nextCursor,
      });
      if (requestSeqRef.current !== seq) return;
      setItems((previous) => [...previous, ...page.items]);
      setNextCursor(asNonEmptyString(page.next_cursor));
    } catch (error: unknown) {
      if (requestSeqRef.current !== seq) return;
      setListError(toUiError(error));
    } finally {
      if (requestSeqRef.current === seq) setLoadingMore(false);
    }
  }

  function refreshAll(): void {
    setRefreshNonce((value) => value + 1);
    if (selectedId !== null) setDetailNonce((value) => value + 1);
  }

  function updateUploadField(field: keyof UploadFormState, value: string): void {
    setUploadForm((previous) => ({ ...previous, [field]: value }));
  }

  async function handleUpload(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    if (!isOwner || uploading) return;
    setUploadError(null);
    setUploadNotice(null);

    const file = uploadFile;
    const title = uploadForm.title.trim();
    const author = uploadForm.author.trim();
    const language = uploadForm.language.trim();
    const version = uploadForm.version.trim();
    const rightsBasis = uploadForm.rights_basis.trim();
    const tags = parseTags(uploadForm.tags);

    if (file === null) {
      setUploadError({ message: 'Выберите файл PDF, DOCX или TXT.' });
      return;
    }
    if (!rightsConfirmed || !noPersonalData) {
      setUploadError({ message: 'Подтвердите права и отсутствие персональных данных.' });
      return;
    }
    if (
      title.length === 0 ||
      author.length === 0 ||
      language.length === 0 ||
      version.length === 0 ||
      rightsBasis.length === 0
    ) {
      setUploadError({ message: 'Заполните обязательные метаданные документа.' });
      return;
    }

    const signature = JSON.stringify({
      title,
      author,
      language,
      version,
      rights_basis: rightsBasis,
      tags,
      rights_confirmed: rightsConfirmed,
      no_personal_data: noPersonalData,
      file: maskFileInfo(file),
    });
    const pending = uploadPendingRef.current;
    const key = pending && pending.signature === signature ? pending.key : newIdempotencyKey();
    uploadPendingRef.current = { signature, key };

    setUploading(true);
    try {
      const form = buildRagUploadForm({
        file,
        title,
        author,
        language,
        version,
        rights_basis: rightsBasis,
        rights_confirmed: 'true',
        no_personal_data: 'true',
        tags,
      });
      const accepted = await api.uploadRagDocument(form, key);
      uploadPendingRef.current = null;
      setUploadNotice(accepted);
      setUploadForm(EMPTY_UPLOAD_FORM);
      setUploadFile(null);
      setRightsConfirmed(false);
      setNoPersonalData(false);
      if (uploadFileInputRef.current) uploadFileInputRef.current.value = '';
      setRefreshNonce((value) => value + 1);
    } catch (error: unknown) {
      const ui = toUiError(error);
      if (ui.status !== undefined) uploadPendingRef.current = null;
      setUploadError(ui);
    } finally {
      setUploading(false);
    }
  }

  async function handleReindex(documentId: string): Promise<void> {
    if (!isOwner || reindexingId !== null) return;
    setActionError(null);
    setActionNotice(null);
    setReindexingId(documentId);
    try {
      const accepted = await api.reindexRagDocument(documentId);
      setActionNotice(
        `Переиндексация поставлена в очередь${accepted.version ? ` (версия ${accepted.version})` : ''}. trace_id: ${accepted.trace_id}`,
      );
      setDetailNonce((value) => value + 1);
      setRefreshNonce((value) => value + 1);
    } catch (error: unknown) {
      setActionError(toUiError(error));
    } finally {
      setReindexingId(null);
    }
  }

  async function handleReindexAll(): Promise<void> {
    if (!isOwner || reindexAllBusy) return;
    setActionError(null);
    setActionNotice(null);
    setReindexAllBusy(true);
    try {
      const accepted = await api.reindexAllRag();
      setActionNotice(
        `Полная переиндексация запрошена: в очередь ${accepted.queued ?? 0}, пропущено ${accepted.skipped ?? 0}. trace_id: ${accepted.trace_id}`,
      );
      setRefreshNonce((value) => value + 1);
    } catch (error: unknown) {
      setActionError(toUiError(error));
    } finally {
      setReindexAllBusy(false);
    }
  }

  async function handleArchive(documentId: string): Promise<void> {
    if (!isOwner || archivingId !== null) return;
    setActionError(null);
    setActionNotice(null);
    setArchivingId(documentId);
    try {
      const archived = await api.archiveRagDocument(documentId);
      setActionNotice(`Документ перемещён в архив. trace_id: ${archived.trace_id}`);
      setArchiveConfirmId(null);
      setDetail((previous) =>
        previous && previous.id === documentId
          ? { ...previous, status: archived.status }
          : previous,
      );
      setItems((previous) =>
        previous.map((item) =>
          item.id === documentId ? { ...item, status: archived.status } : item,
        ),
      );
      setDetailNonce((value) => value + 1);
      setRefreshNonce((value) => value + 1);
    } catch (error: unknown) {
      setActionError(toUiError(error));
    } finally {
      setArchivingId(null);
    }
  }

  async function handleDownload(document: RagDocument): Promise<void> {
    if (!isOwner || downloadingId !== null) return;
    setActionError(null);
    setActionNotice(null);
    setDownloadingId(document.id);
    try {
      const blob = await api.downloadRagDocument(document.id);
      const url = URL.createObjectURL(blob);
      const link = window.document.createElement('a');
      link.href = url;
      link.download = document.file_name.length > 0 ? document.file_name : 'rag-document';
      window.document.body.appendChild(link);
      link.click();
      link.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
      setActionNotice(`Файл «${document.file_name}» скачан.`);
    } catch (error: unknown) {
      setActionError(toUiError(error));
    } finally {
      setDownloadingId(null);
    }
  }

  function openEdit(document: RagDocument): void {
    setEdit({
      title: document.title,
      author: document.author,
      language: document.language,
      rights_basis: document.rights_basis,
      tags: document.tags.join(', '),
      rights_confirmed: document.rights_confirmed,
      no_personal_data: document.no_personal_data,
    });
    setEditOpen(true);
    setEditError(null);
    setEditNotice(null);
  }

  function updateEditField(field: keyof EditState, value: string | boolean): void {
    setEdit((previous) => (previous === null ? previous : { ...previous, [field]: value }));
  }

  async function handleSaveEdit(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    if (!isOwner || !detail || !edit || editSaving) return;
    setEditError(null);
    setEditNotice(null);
    setEditSaving(true);
    const dto: PatchRagDocumentDto = {
      title: edit.title.trim(),
      author: edit.author.trim(),
      language: edit.language.trim(),
      rights_basis: edit.rights_basis.trim(),
      tags: parseTags(edit.tags),
      rights_confirmed: edit.rights_confirmed,
      no_personal_data: edit.no_personal_data,
    };
    try {
      const updated = await api.patchRagDocument(detail.id, dto);
      setDetail((previous) =>
        previous
          ? {
              ...previous,
              ...updated,
              versions: updated.versions ?? previous.versions,
            }
          : updated,
      );
      setItems((previous) =>
        previous.map((item) => (item.id === updated.id ? { ...item, ...updated } : item)),
      );
      setEditOpen(false);
      setEditNotice('Метаданные сохранены.');
      setDetailNonce((value) => value + 1);
      setRefreshNonce((value) => value + 1);
    } catch (error: unknown) {
      setEditError(toUiError(error));
    } finally {
      setEditSaving(false);
    }
  }

  async function handleVersionUpload(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    if (!isOwner || !detail || versionBusy) return;
    setVersionError(null);
    setVersionNotice(null);
    const file = versionFile;
    const version = versionValue.trim();
    if (file === null) {
      setVersionError({ message: 'Выберите файл новой версии.' });
      return;
    }
    if (version.length === 0) {
      setVersionError({ message: 'Укажите версию документа.' });
      return;
    }
    const signature = JSON.stringify({
      document_id: detail.id,
      version,
      title: detail.title,
      author: detail.author,
      language: detail.language,
      rights_basis: detail.rights_basis,
      tags: detail.tags,
      file: maskFileInfo(file),
    });
    const pending = versionPendingRef.current;
    const key = pending && pending.signature === signature ? pending.key : newIdempotencyKey();
    versionPendingRef.current = { signature, key };

    setVersionBusy(true);
    try {
      const form = buildRagUploadForm({
        file,
        title: detail.title,
        author: detail.author,
        language: detail.language,
        version,
        rights_basis: detail.rights_basis,
        rights_confirmed: 'true',
        no_personal_data: 'true',
        tags: detail.tags,
      });
      const accepted = await api.uploadRagDocumentVersion(detail.id, form, key);
      versionPendingRef.current = null;
      setVersionNotice(accepted);
      setVersionFile(null);
      setVersionValue('');
      if (versionFileInputRef.current) versionFileInputRef.current.value = '';
      setDetailNonce((value) => value + 1);
      setRefreshNonce((value) => value + 1);
    } catch (error: unknown) {
      const ui = toUiError(error);
      if (ui.status !== undefined) versionPendingRef.current = null;
      setVersionError(ui);
    } finally {
      setVersionBusy(false);
    }
  }

  const versions: RagDocumentVersion[] = detail?.versions ?? [];
  const canManageDocument =
    isOwner && detail !== null && detail.status !== 'archived';
  const canAddVersion =
    canManageDocument && detail.rights_confirmed && detail.no_personal_data;

  return (
    <>
      <div className="page-head">
        <div className="row">
          <h2>RAG-библиотека</h2>
          <span className="tag">PDF · DOCX · TXT</span>
        </div>
        <div className="row">
          {isOwner ? (
            <button
              type="button"
              className="secondary"
              disabled={reindexAllBusy}
              onClick={() => void handleReindexAll()}
            >
              {reindexAllBusy ? 'Запрос…' : 'Переиндексировать всё'}
            </button>
          ) : null}
          <button
            type="button"
            className="secondary"
            disabled={loading}
            onClick={refreshAll}
          >
            Обновить
          </button>
        </div>
      </div>

      {isOwner ? (
        <p className="meta">
          Управление библиотекой доступно владельцу: загрузка, новые версии, метаданные, права,
          теги, переиндексация, архив и скачивание оригинала.
        </p>
      ) : (
        <div className="notice notice-info" role="status">
          <div className="notice-title">Только чтение</div>
          <div>
            Управление RAG-библиотекой доступно только владельцу. Вам доступны поиск, RAG-чат,
            цитаты и чтение метаданных.
          </div>
        </div>
      )}

      {selectedId === null && actionError ? <ErrorNotice error={actionError} /> : null}
      {selectedId === null && actionNotice ? (
        <div className="notice notice-success inline-notice" role="status">
          {actionNotice}
        </div>
      ) : null}

      {isOwner ? (
        <section className="panel" aria-labelledby="rag-upload-title">
          <h2 id="rag-upload-title">Загрузить документ</h2>
          <p className="meta">
            Файл сохраняется в приватное хранилище и индексируется асинхронно. Загрузка без
            подтверждённых прав и без персональных данных отклоняется сервером.
          </p>
          {uploadNotice ? (
            <div className="notice notice-success inline-notice" role="status">
              Документ принят: document_id: <code>{uploadNotice.document_id}</code> · версия{' '}
              {uploadNotice.version} · статус {ragStatusLabel(uploadNotice.status)} · trace_id:{' '}
              <code>{uploadNotice.trace_id}</code>
            </div>
          ) : null}
          {uploadError ? <ErrorNotice error={uploadError} /> : null}
          <form onSubmit={(event) => void handleUpload(event)}>
            <label htmlFor="rag-file">
              Файл <span className="required">*</span>
            </label>
            <input
              id="rag-file"
              ref={uploadFileInputRef}
              type="file"
              accept=".pdf,.docx,.txt,application/pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document,text/plain"
              onChange={(event: ChangeEvent<HTMLInputElement>) => {
                setUploadFile(event.target.files?.[0] ?? null);
                setUploadError(null);
              }}
            />

            <div className="form-grid">
              <div>
                <label htmlFor="rag-title">
                  Название <span className="required">*</span>
                </label>
                <input
                  id="rag-title"
                  type="text"
                  value={uploadForm.title}
                  onChange={(event) => updateUploadField('title', event.target.value)}
                />
              </div>
              <div>
                <label htmlFor="rag-author">
                  Автор <span className="required">*</span>
                </label>
                <input
                  id="rag-author"
                  type="text"
                  value={uploadForm.author}
                  onChange={(event) => updateUploadField('author', event.target.value)}
                />
              </div>
              <div>
                <label htmlFor="rag-language">
                  Язык <span className="required">*</span>
                </label>
                <input
                  id="rag-language"
                  type="text"
                  value={uploadForm.language}
                  placeholder="ru"
                  onChange={(event) => updateUploadField('language', event.target.value)}
                />
              </div>
              <div>
                <label htmlFor="rag-version">
                  Версия <span className="required">*</span>
                </label>
                <input
                  id="rag-version"
                  type="text"
                  value={uploadForm.version}
                  onChange={(event) => updateUploadField('version', event.target.value)}
                />
              </div>
            </div>

            <label htmlFor="rag-rights-basis">
              Основание прав <span className="required">*</span>
            </label>
            <input
              id="rag-rights-basis"
              type="text"
              value={uploadForm.rights_basis}
              onChange={(event) => updateUploadField('rights_basis', event.target.value)}
            />

            <label htmlFor="rag-tags">Теги (через запятую)</label>
            <input
              id="rag-tags"
              type="text"
              value={uploadForm.tags}
              onChange={(event) => updateUploadField('tags', event.target.value)}
              placeholder="психология, привязанность"
            />

            <label className="check-line" htmlFor="rag-rights-confirmed">
              <input
                id="rag-rights-confirmed"
                type="checkbox"
                checked={rightsConfirmed}
                onChange={(event) => setRightsConfirmed(event.target.checked)}
              />
              <span>Права на использование документа подтверждены</span>
            </label>
            <label className="check-line" htmlFor="rag-no-pd">
              <input
                id="rag-no-pd"
                type="checkbox"
                checked={noPersonalData}
                onChange={(event) => setNoPersonalData(event.target.checked)}
              />
              <span>Персональных данных в документе нет</span>
            </label>
            <p className="meta">
              Фрагменты документов отправляются в OpenAI для эмбеддингов и в текущую LLM для
              ответов. Не загружайте персональные данные.
            </p>

            <div className="form-actions">
              <button type="submit" className="primary" disabled={uploading}>
                {uploading ? 'Загрузка…' : 'Загрузить документ'}
              </button>
            </div>
          </form>
        </section>
      ) : null}

      <section className="panel" aria-labelledby="rag-library-title">
        <div className="panel-head">
          <h2 id="rag-library-title">Документы</h2>
        </div>
        <div className="filters">
          <label htmlFor="rag-status-filter">Статус</label>
          <select
            id="rag-status-filter"
            value={statusFilter}
            onChange={(event) => {
              setStatusFilter(event.target.value as RagDocumentStatus | '');
              setSelectedId(null);
            }}
          >
            <option value="">Все статусы</option>
            {RAG_DOCUMENT_STATUSES.map((status) => (
              <option key={status} value={status}>
                {ragStatusLabel(status)}
              </option>
            ))}
          </select>
        </div>

        {listError ? <ErrorNotice error={listError} /> : null}
        {loading && items.length === 0 ? <p className="meta">Загрузка библиотеки…</p> : null}
        {!loading && listError === null && items.length === 0 ? (
          <p className="meta">
            {isOwner
              ? 'Документов пока нет. Загрузите первый файл.'
              : 'Документов пока нет.'}
          </p>
        ) : null}

        <ul className="doc-list">
          {items.map((document) => (
            <li key={document.id}>
              <article
                className={`doc-card${selectedId === document.id ? ' is-selected' : ''}`}
              >
                <div className="doc-card-head">
                  <div className="row">
                    <strong>{document.title}</strong>
                    <span className={`status rag-status-${document.status}`}>
                      {ragStatusLabel(document.status)}
                    </span>
                  </div>
                  <button
                    type="button"
                    className="secondary"
                    onClick={() => {
                      setSelectedId(document.id);
                      setActionError(null);
                      setActionNotice(null);
                      setArchiveConfirmId(null);
                    }}
                  >
                    Подробнее
                  </button>
                </div>
                <div className="meta">
                  Автор: {document.author} · язык: {document.language} · версия:{' '}
                  {document.version} · файл: {document.file_name} ({formatBytes(document.size)}) ·
                  страниц: {document.page_count ?? '—'}
                </div>
                <div className="meta">
                  Права: {document.rights_confirmed ? 'подтверждены' : 'не подтверждены'} · ПД:{' '}
                  {document.no_personal_data ? 'нет' : 'не подтверждено'} · теги:{' '}
                  {document.tags.length > 0 ? document.tags.join(', ') : '—'}
                </div>
                <div className="meta">
                  Создан: {formatDateTime(document.created_at)} · обновлён:{' '}
                  {formatDateTime(document.updated_at)} · id: <code>{document.id}</code>
                </div>
                {document.error_code ? (
                  <div className="meta">
                    Ошибка индексации: <code>{document.error_code}</code>
                  </div>
                ) : null}
              </article>
            </li>
          ))}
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

      {selectedId !== null ? (
        <section className="panel" aria-labelledby="rag-detail-title">
          <div className="panel-head">
            <h2 id="rag-detail-title">Карточка документа</h2>
            <div className="row">
              <button
                type="button"
                className="secondary"
                onClick={() => setDetailNonce((value) => value + 1)}
                disabled={detailLoading}
              >
                {detailLoading ? 'Обновление…' : 'Обновить'}
              </button>
              <button
                type="button"
                className="secondary"
                onClick={() => setSelectedId(null)}
              >
                Закрыть
              </button>
            </div>
          </div>

          {detailError ? <ErrorNotice error={detailError} /> : null}
          {detailLoading && detail === null ? <p className="meta">Загрузка карточки…</p> : null}

          {detail ? (
            <>
              <div className="row">
                <h3>{detail.title}</h3>
                <span className={`status rag-status-${detail.status}`}>
                  {ragStatusLabel(detail.status)}
                </span>
                {detail.error_code ? (
                  <span className="tag">код: {detail.error_code}</span>
                ) : null}
              </div>
              <dl className="kv">
                <div>
                  <dt>document_id</dt>
                  <dd>
                    <code>{detail.id}</code>
                  </dd>
                </div>
                <div>
                  <dt>Профиль</dt>
                  <dd>
                    <code>{detail.profile_id}</code>
                  </dd>
                </div>
                <div>
                  <dt>Создал</dt>
                  <dd>
                    <code>{detail.created_by}</code>
                  </dd>
                </div>
                <div>
                  <dt>Автор</dt>
                  <dd>{detail.author}</dd>
                </div>
                <div>
                  <dt>Язык</dt>
                  <dd>{detail.language}</dd>
                </div>
                <div>
                  <dt>Текущая версия</dt>
                  <dd>{detail.current_version}</dd>
                </div>
                <div>
                  <dt>Права</dt>
                  <dd>
                    {detail.rights_confirmed ? 'подтверждены' : 'не подтверждены'} ·{' '}
                    {detail.rights_basis}
                  </dd>
                </div>
                <div>
                  <dt>Персональные данные</dt>
                  <dd>{detail.no_personal_data ? 'нет' : 'не подтверждено'}</dd>
                </div>
                <div>
                  <dt>Файл</dt>
                  <dd>
                    {detail.file_name} · {detail.mime} · {formatBytes(detail.size)} · страниц:{' '}
                    {detail.page_count ?? '—'}
                  </dd>
                </div>
                <div>
                  <dt>Теги</dt>
                  <dd>{detail.tags.length > 0 ? detail.tags.join(', ') : '—'}</dd>
                </div>
                <div>
                  <dt>Создан</dt>
                  <dd>{formatDateTime(detail.created_at)}</dd>
                </div>
                <div>
                  <dt>Обновлён</dt>
                  <dd>{formatDateTime(detail.updated_at)}</dd>
                </div>
              </dl>

              <h3>Версии</h3>
              {versions.length === 0 ? (
                <p className="meta">Данные о версиях не получены.</p>
              ) : (
                <ul className="version-list">
                  {versions.map((version) => (
                    <li key={version.id} className="version-card">
                      <div className="row">
                        <strong>v{version.version}</strong>
                        {version.is_current ? <span className="tag">текущая</span> : null}
                        <span className={`status rag-status-${version.status}`}>
                          {ragStatusLabel(version.status)}
                        </span>
                      </div>
                      <div className="meta">
                        Файл: {version.file_name} · {version.mime} ·{' '}
                        {formatBytes(version.size)} · страниц: {version.page_count ?? '—'}
                      </div>
                      <div className="meta">
                        checksum: <code>{version.checksum}</code>
                      </div>
                      <div className="meta">
                        Модель эмбеддингов: {version.embedding_model ?? '—'} · размерность:{' '}
                        {version.embedding_dimensions ?? '—'} · токены:{' '}
                        {version.embedding_tokens} · стоимость:{' '}
                        {version.embedding_cost_usd.toFixed(6)} USD
                      </div>
                      <div className="meta">
                        Создана: {formatDateTime(version.created_at)}
                        {version.indexed_at
                          ? ` · проиндексирована: ${formatDateTime(version.indexed_at)}`
                          : ''}
                        {version.error_code ? ` · ошибка: ${version.error_code}` : ''}
                      </div>
                    </li>
                  ))}
                </ul>
              )}

              {isOwner ? (
                <div className="doc-actions">
                  {actionError ? <ErrorNotice error={actionError} /> : null}
                  {actionNotice ? (
                    <div className="notice notice-success inline-notice" role="status">
                      {actionNotice}
                    </div>
                  ) : null}

                  <div className="row">
                    <button
                      type="button"
                      className="secondary"
                      disabled={downloadingId !== null}
                      onClick={() => void handleDownload(detail)}
                    >
                      {downloadingId === detail.id ? 'Скачивание…' : 'Скачать оригинал'}
                    </button>
                    {canManageDocument ? (
                      <>
                        <button
                          type="button"
                          className="secondary"
                          disabled={reindexingId !== null || !canAddVersion}
                          onClick={() => void handleReindex(detail.id)}
                        >
                          {reindexingId === detail.id
                            ? 'Переиндексация…'
                            : 'Переиндексировать'}
                        </button>
                        <button
                          type="button"
                          className="secondary"
                          disabled={archivingId !== null}
                          onClick={() => setArchiveConfirmId(detail.id)}
                        >
                          {archivingId === detail.id ? 'Архивация…' : 'В архив'}
                        </button>
                      </>
                    ) : null}
                  </div>

                  {archiveConfirmId === detail.id ? (
                    <div className="inline-confirm" role="group" aria-label="Подтверждение архива">
                      <p>
                        Переместить документ в архив? Он будет сразу исключён из поиска и RAG-чата.
                      </p>
                      <div className="row">
                        <button
                          type="button"
                          className="primary"
                          disabled={archivingId !== null}
                          onClick={() => void handleArchive(detail.id)}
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

                  {!detail.rights_confirmed || !detail.no_personal_data ? (
                    <p className="notice notice-warn inline-notice">
                      Подтверждение прав или отсутствия ПД снято: поиск исключает документ,
                      переиндексация и новые версии недоступны до восстановления флагов.
                    </p>
                  ) : null}

                  {detail.status === 'archived' ? (
                    <p className="meta">
                      Документ в архиве: изменение, переиндексация и новые версии недоступны.
                    </p>
                  ) : (
                    <>
                      <div className="row">
                        <button
                          type="button"
                          className="secondary"
                          onClick={() => openEdit(detail)}
                        >
                          Редактировать метаданные
                        </button>
                        {editOpen ? (
                          <button
                            type="button"
                            className="secondary"
                            onClick={() => {
                              setEditOpen(false);
                              setEditError(null);
                              setEditNotice(null);
                            }}
                          >
                            Скрыть форму
                          </button>
                        ) : null}
                      </div>

                      {editNotice ? (
                        <div className="notice notice-success inline-notice" role="status">
                          {editNotice}
                        </div>
                      ) : null}
                      {editError ? <ErrorNotice error={editError} /> : null}

                      {editOpen && edit ? (
                        <form
                          className="edit-form"
                          onSubmit={(event) => void handleSaveEdit(event)}
                        >
                          <h4>Метаданные, права и теги</h4>
                          <div className="form-grid">
                            <div>
                              <label htmlFor="rag-edit-title">Название</label>
                              <input
                                id="rag-edit-title"
                                type="text"
                                value={edit.title}
                                onChange={(event) =>
                                  updateEditField('title', event.target.value)
                                }
                              />
                            </div>
                            <div>
                              <label htmlFor="rag-edit-author">Автор</label>
                              <input
                                id="rag-edit-author"
                                type="text"
                                value={edit.author}
                                onChange={(event) =>
                                  updateEditField('author', event.target.value)
                                }
                              />
                            </div>
                            <div>
                              <label htmlFor="rag-edit-language">Язык</label>
                              <input
                                id="rag-edit-language"
                                type="text"
                                value={edit.language}
                                onChange={(event) =>
                                  updateEditField('language', event.target.value)
                                }
                              />
                            </div>
                            <div>
                              <label htmlFor="rag-edit-tags">Теги (через запятую)</label>
                              <input
                                id="rag-edit-tags"
                                type="text"
                                value={edit.tags}
                                onChange={(event) =>
                                  updateEditField('tags', event.target.value)
                                }
                              />
                            </div>
                          </div>
                          <label htmlFor="rag-edit-rights-basis">Основание прав</label>
                          <input
                            id="rag-edit-rights-basis"
                            type="text"
                            value={edit.rights_basis}
                            onChange={(event) =>
                              updateEditField('rights_basis', event.target.value)
                            }
                          />
                          <label className="check-line" htmlFor="rag-edit-rights-confirmed">
                            <input
                              id="rag-edit-rights-confirmed"
                              type="checkbox"
                              checked={edit.rights_confirmed}
                              onChange={(event) =>
                                updateEditField('rights_confirmed', event.target.checked)
                              }
                            />
                            <span>Права на использование подтверждены</span>
                          </label>
                          <label className="check-line" htmlFor="rag-edit-no-pd">
                            <input
                              id="rag-edit-no-pd"
                              type="checkbox"
                              checked={edit.no_personal_data}
                              onChange={(event) =>
                                updateEditField('no_personal_data', event.target.checked)
                              }
                            />
                            <span>Персональных данных нет</span>
                          </label>
                          <div className="form-actions">
                            <button
                              type="submit"
                              className="primary"
                              disabled={editSaving}
                            >
                              {editSaving ? 'Сохранение…' : 'Сохранить'}
                            </button>
                          </div>
                        </form>
                      ) : null}

                      <h4>Новая версия</h4>
                      {canAddVersion ? (
                        <form onSubmit={(event) => void handleVersionUpload(event)}>
                          {versionNotice ? (
                            <div
                              className="notice notice-success inline-notice"
                              role="status"
                            >
                              Версия принята: {versionNotice.version} · статус{' '}
                              {ragStatusLabel(versionNotice.status)} · trace_id:{' '}
                              <code>{versionNotice.trace_id}</code>
                            </div>
                          ) : null}
                          {versionError ? <ErrorNotice error={versionError} /> : null}
                          <div className="form-grid">
                            <div>
                              <label htmlFor="rag-version-file">
                                Файл версии <span className="required">*</span>
                              </label>
                              <input
                                id="rag-version-file"
                                ref={versionFileInputRef}
                                type="file"
                                accept=".pdf,.docx,.txt,application/pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document,text/plain"
                                onChange={(event) => {
                                  setVersionFile(event.target.files?.[0] ?? null);
                                  setVersionError(null);
                                }}
                              />
                            </div>
                            <div>
                              <label htmlFor="rag-version-value">
                                Версия <span className="required">*</span>
                              </label>
                              <input
                                id="rag-version-value"
                                type="text"
                                value={versionValue}
                                placeholder="например, 2"
                                onChange={(event) => setVersionValue(event.target.value)}
                              />
                            </div>
                          </div>
                          <p className="meta">
                            Метаданные берутся из карточки; измените их отдельным действием,
                            если нужно. Старая версия и её чанки сохраняются.
                          </p>
                          <div className="form-actions">
                            <button
                              type="submit"
                              className="primary"
                              disabled={versionBusy}
                            >
                              {versionBusy ? 'Загрузка…' : 'Загрузить новую версию'}
                            </button>
                          </div>
                        </form>
                      ) : (
                        <p className="meta">
                          Новая версия недоступна, пока не восстановлены подтверждение прав и
                          отсутствие ПД.
                        </p>
                      )}
                    </>
                  )}
                </div>
              ) : (
                <p className="meta">
                  Управление документом (изменение, переиндексация, архив, скачивание, новые
                  версии) доступно только владельцу.
                </p>
              )}
            </>
          ) : null}
        </section>
      ) : null}
    </>
  );
}
