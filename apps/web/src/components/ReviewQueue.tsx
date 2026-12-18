import { useEffect, useRef, useState } from 'react';
import type {
  DraftVersionDto,
  ReviewQueueResponseDto,
  RenderAcceptedDto,
} from '@reels/api-client';
import { api } from '../lib/api';
import { toUiError, type UiError } from '../lib/errors';
import { useMediaCatalog } from '../lib/media-catalog';
import {
  buildRenderRequest,
  draftStatusLabel,
  fileAvailableLabel,
  formatDimensions,
  formatDurationSec,
  parseTemplateKey,
  templateKey,
} from '../lib/media';
import { formatDateTime } from '../lib/format';
import { newIdempotencyKey } from '../lib/idempotency';
import type { UserRole } from '../lib/types';
import { DraftPreview } from './DraftPreview';
import { ErrorNotice } from './ErrorNotice';
import { MediaSelectionFields } from './MediaSelectionFields';

type ReviewQueueItem = ReviewQueueResponseDto['items'][number];

const PAGE_SIZE = 20;

interface ReviewQueueProps {
  role: UserRole;
  onOpenJob: (jobId: string) => void;
}

export function ReviewQueue({ role, onOpenJob }: ReviewQueueProps) {
  const isOwner = role === 'owner';
  const catalog = useMediaCatalog();

  const [items, setItems] = useState<ReviewQueueItem[] | null>(null);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [listError, setListError] = useState<UiError | null>(null);
  const [refreshNonce, setRefreshNonce] = useState(0);
  const requestSeqRef = useRef(0);

  const [reasons, setReasons] = useState<Record<string, string>>({});
  const [decidingId, setDecidingId] = useState<string | null>(null);
  const [actionError, setActionError] = useState<UiError | null>(null);
  const [actionNotice, setActionNotice] = useState<string | null>(null);
  const [lastDecided, setLastDecided] = useState<{ jobId: string; label: string } | null>(null);

  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [detail, setDetail] = useState<DraftVersionDto | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailError, setDetailError] = useState<UiError | null>(null);
  const [detailNonce, setDetailNonce] = useState(0);

  const [reworkFor, setReworkFor] = useState<ReviewQueueItem | null>(null);
  const [reworkTemplateKey, setReworkTemplateKey] = useState('');
  const [reworkMusicTrackId, setReworkMusicTrackId] = useState('');
  const [reworkBusy, setReworkBusy] = useState(false);
  const [reworkError, setReworkError] = useState<UiError | null>(null);
  const [reworkNotice, setReworkNotice] = useState<RenderAcceptedDto | null>(null);
  const pendingReworkRef = useRef<{ signature: string; key: string } | null>(null);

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
      .listReviewQueue({ limit: PAGE_SIZE })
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
  }, [isOwner, refreshNonce]);

  useEffect(() => {
    if (!isOwner || expandedId === null) {
      setDetail(null);
      setDetailError(null);
      setDetailLoading(false);
      return;
    }
    const item = (items ?? []).find((entry) => entry.draft_version_id === expandedId);
    if (!item) {
      setDetail(null);
      return;
    }
    let cancelled = false;
    setDetail(null);
    setDetailLoading(true);
    setDetailError(null);
    void api
      .getDraftVersion(item.draft_id, item.version)
      .then((response) => {
        if (cancelled) return;
        setDetail(response);
      })
      .catch((cause: unknown) => {
        if (cancelled) return;
        setDetailError(toUiError(cause));
      })
      .finally(() => {
        if (!cancelled) setDetailLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [isOwner, expandedId, items, detailNonce]);

  if (!isOwner) {
    return (
      <div className="panel">
        <div className="page-head">
          <h2>Ревью</h2>
        </div>
        <div className="notice notice-info" role="status">
          <div className="notice-title">Только владелец</div>
          <div>
            Ревью черновиков выполняет владелец. Роль reviewer в S3 не активируется; автор не
            одобряет и не отклоняет свой черновик.
          </div>
        </div>
      </div>
    );
  }

  async function loadMore(): Promise<void> {
    if (nextCursor === null || loadingMore) return;
    const seq = requestSeqRef.current;
    setLoadingMore(true);
    setListError(null);
    try {
      const page = await api.listReviewQueue({ limit: PAGE_SIZE, cursor: nextCursor });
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

  function refresh(): void {
    setRefreshNonce((value) => value + 1);
  }

  function toggleDetails(item: ReviewQueueItem): void {
    if (expandedId === item.draft_version_id) {
      setExpandedId(null);
      setDetail(null);
      setDetailError(null);
      setReworkFor(null);
      return;
    }
    setExpandedId(item.draft_version_id);
    setDetailNonce((value) => value + 1);
    setReworkFor(null);
    setReworkError(null);
    setReworkNotice(null);
  }

  async function handleDecide(
    item: ReviewQueueItem,
    decision: 'approve' | 'reject',
  ): Promise<void> {
    if (decidingId !== null) return;
    setActionError(null);
    setActionNotice(null);
    const reason = (reasons[item.draft_version_id] ?? '').trim();
    if (decision === 'reject' && reason.length === 0) {
      setActionError({ message: 'Для отклонения версии укажите причину.' });
      return;
    }
    setDecidingId(item.draft_version_id);
    try {
      const response = await api.decideReview(item.draft_version_id, {
        decision,
        reason: reason.length > 0 ? reason : undefined,
      });
      setActionNotice(
        decision === 'approve'
          ? `Версия ${item.version} одобрена. trace_id: ${response.trace_id}. Экспорт доступен в карточке job (раздел «Мои job»).`
          : `Версия ${item.version} отклонена. trace_id: ${response.trace_id}. Исправление — новой версией (rework).`,
      );
      setLastDecided({
        jobId: item.job_id,
        label: `Открыть job для версии ${item.version}`,
      });
      setReasons((previous) => {
        const next = { ...previous };
        delete next[item.draft_version_id];
        return next;
      });
      if (expandedId === item.draft_version_id) {
        setExpandedId(null);
        setDetail(null);
      }
      setReworkFor(null);
      refresh();
    } catch (cause: unknown) {
      const ui = toUiError(cause);
      setActionError(ui);
      if (ui.status === 409) refresh();
    } finally {
      setDecidingId(null);
    }
  }

  async function openRework(item: ReviewQueueItem): Promise<void> {
    setActionError(null);
    setReworkError(null);
    setReworkNotice(null);
    let version: DraftVersionDto | null = null;
    if (expandedId === item.draft_version_id && detail !== null) {
      version = detail;
    } else {
      try {
        version = await api.getDraftVersion(item.draft_id, item.version);
      } catch (cause: unknown) {
        setActionError(toUiError(cause));
        return;
      }
    }
    if (version === null) {
      setActionError({ message: 'Не удалось загрузить версию для rework.' });
      return;
    }
    const trackActive =
      version.music_track_id !== null &&
      catalog.tracks.some((track) => track.id === version.music_track_id);
    setReworkFor(item);
    setReworkTemplateKey(templateKey(version.template_id, version.template_version));
    setReworkMusicTrackId(trackActive ? version.music_track_id ?? '' : '');
    pendingReworkRef.current = null;
  }

  async function handleRework(): Promise<void> {
    if (reworkFor === null || reworkBusy) return;
    setReworkError(null);
    setReworkNotice(null);
    const parsed = parseTemplateKey(reworkTemplateKey);
    if (!parsed) {
      setReworkError({ message: 'Выберите шаблон для новой версии.' });
      return;
    }
    const body = buildRenderRequest({
      templateId: parsed.id,
      templateVersion: parsed.version,
      musicTrackId: reworkMusicTrackId.length > 0 ? reworkMusicTrackId : null,
    });
    const signature = JSON.stringify({ item: reworkFor.draft_id, body });
    const pending = pendingReworkRef.current;
    const key = pending && pending.signature === signature ? pending.key : newIdempotencyKey();
    pendingReworkRef.current = { signature, key };
    setReworkBusy(true);
    try {
      const accepted = await api.createDraftVersion(reworkFor.draft_id, body, key);
      pendingReworkRef.current = null;
      setReworkNotice(accepted);
      setReworkFor(null);
      refresh();
    } catch (cause: unknown) {
      const ui = toUiError(cause);
      if (ui.status !== undefined) pendingReworkRef.current = null;
      setReworkError(ui);
    } finally {
      setReworkBusy(false);
    }
  }

  return (
    <>
      <div className="page-head">
        <div className="row">
          <h2>Ревью черновиков</h2>
          <span className="tag">owner-only</span>
        </div>
        <button type="button" className="secondary" disabled={loading} onClick={refresh}>
          Обновить
        </button>
      </div>
      <p className="meta">
        Очередь готовых версий (status ready). Approve/reject выполняет владелец; reject — с
        обязательной причиной. Решение append-only, повтор по той же версии — конфликт 409.
        Rework создаёт новую версию; старая версия и ревью сохраняются. Автор не одобряет свой
        черновик (403).
      </p>

      {actionError ? <ErrorNotice error={actionError} /> : null}
      {actionNotice ? (
        <div className="notice notice-success inline-notice" role="status">
          {actionNotice}
          {lastDecided ? (
            <>
              {' '}
              <button
                type="button"
                className="secondary"
                onClick={() => onOpenJob(lastDecided.jobId)}
              >
                {lastDecided.label}
              </button>
            </>
          ) : null}
        </div>
      ) : null}
      {reworkNotice ? (
        <div className="notice notice-success inline-notice" role="status">
          Новая версия создана: draft_version_id: <code>{reworkNotice.draft_version_id}</code> ·
          статус {draftStatusLabel(reworkNotice.status)} · trace_id:{' '}
          <code>{reworkNotice.trace_id}</code>. Она появится в очереди после готовности рендера.
        </div>
      ) : null}

      <section className="panel" aria-labelledby="review-queue-title">
        <div className="panel-head">
          <h3 id="review-queue-title">Очередь</h3>
        </div>
        {listError ? (
          <ErrorNotice error={listError}>
            <button type="button" className="secondary" onClick={refresh} disabled={loading}>
              Повторить
            </button>
          </ErrorNotice>
        ) : null}
        {items === null && listError === null ? <p className="meta">Загрузка очереди…</p> : null}
        {items !== null && items.length === 0 && listError === null ? (
          <p className="meta">Готовых версий для ревью нет.</p>
        ) : null}

        <div className="stack">
          {(items ?? []).map((item) => {
            const expanded = expandedId === item.draft_version_id;
            const reason = reasons[item.draft_version_id] ?? '';
            const busy = decidingId !== null;
            const reworkOpen = reworkFor?.draft_version_id === item.draft_version_id;
            return (
              <article key={item.draft_version_id} className="version-card">
                <div className="row">
                  <strong>Версия {item.version}</strong>
                  <span className={`status status-${item.status}`}>
                    {draftStatusLabel(item.status)}
                  </span>
                  <span className="meta">
                    draft_id: <code>{item.draft_id}</code> · job_id: <code>{item.job_id}</code>
                  </span>
                </div>
                <div className="meta">
                  Шаблон: <code>{item.template_id}</code> v{item.template_version} · длительность:{' '}
                  {formatDurationSec(item.duration_sec)} · создана:{' '}
                  {formatDateTime(item.created_at)} · trace_id: <code>{item.trace_id}</code>
                </div>
                <div className="row">
                  <button type="button" className="secondary" onClick={() => toggleDetails(item)}>
                    {expanded ? 'Скрыть подробности' : 'Подробнее и предпросмотр'}
                  </button>
                  <button
                    type="button"
                    className="secondary"
                    onClick={() => onOpenJob(item.job_id)}
                  >
                    Открыть job
                  </button>
                  <button
                    type="button"
                    className="secondary"
                    disabled={reworkBusy}
                    onClick={() => {
                      if (reworkOpen) {
                        setReworkFor(null);
                        setReworkError(null);
                      } else {
                        void openRework(item);
                      }
                    }}
                  >
                    {reworkOpen ? 'Скрыть rework' : 'Rework — новая версия'}
                  </button>
                </div>

                {expanded ? (
                  <div className="version-detail">
                    {detailLoading ? <p className="meta">Загрузка версии…</p> : null}
                    {detailError ? (
                      <ErrorNotice error={detailError}>
                        <button
                          type="button"
                          className="secondary"
                          onClick={() => setDetailNonce((value) => value + 1)}
                        >
                          Повторить
                        </button>
                      </ErrorNotice>
                    ) : null}
                    {detail ? (
                      <>
                        <div className="meta">
                          Формат: {formatDimensions(detail.width, detail.height)} ·{' '}
                          {detail.fps !== null ? `${detail.fps} fps` : 'fps —'} · кодек:{' '}
                          {detail.codec ?? '—'} · аудио:{' '}
                          {detail.audio === null ? '—' : detail.audio ? 'есть' : 'нет'}
                        </div>
                        <div className="meta">
                          Файлы: без музыки — {fileAvailableLabel(detail.without_music.available)}
                          {detail.without_music.checksum ? (
                            <>
                              {' '}
                              (<code>{detail.without_music.checksum}</code>)
                            </>
                          ) : null}
                          ; с музыкой — {fileAvailableLabel(detail.with_music.available)}
                          {detail.with_music.checksum ? (
                            <>
                              {' '}
                              (<code>{detail.with_music.checksum}</code>)
                            </>
                          ) : null}
                        </div>
                        <div className="meta">
                          Создана: {formatDateTime(detail.created_at)} · trace_id:{' '}
                          <code>{detail.trace_id}</code>
                          {detail.music_track_id ? (
                            <>
                              {' '}
                              · трек: <code>{detail.music_track_id}</code>
                            </>
                          ) : (
                            ' · без музыки'
                          )}
                        </div>
                        {detail.error_code ? (
                          <p className="notice notice-error inline-notice">
                            Ошибка: <code>{detail.error_code}</code>{' '}
                            {detail.error_message ?? ''}
                          </p>
                        ) : null}
                        <DraftPreview version={detail} />
                        {detail.manifest ? (
                          <details className="manifest-details">
                            <summary>RenderManifest</summary>
                            <pre className="json-block">
                              {JSON.stringify(detail.manifest, null, 2)}
                            </pre>
                          </details>
                        ) : null}
                        <p className="meta">
                          Предпросмотр read-only доступен до решения; скачивание и экспорт —
                          только после approve (в карточке job, владелец/автор профиля).
                        </p>
                      </>
                    ) : null}
                  </div>
                ) : null}

                <label htmlFor={`review-reason-${item.draft_version_id}`}>
                  Причина / комментарий (обязательна для отклонения)
                </label>
                <input
                  id={`review-reason-${item.draft_version_id}`}
                  type="text"
                  maxLength={2000}
                  value={reason}
                  disabled={busy}
                  onChange={(event) =>
                    setReasons((previous) => ({
                      ...previous,
                      [item.draft_version_id]: event.target.value,
                    }))
                  }
                />
                <div className="row">
                  <button
                    type="button"
                    className="primary"
                    disabled={busy}
                    onClick={() => void handleDecide(item, 'approve')}
                  >
                    {decidingId === item.draft_version_id ? 'Сохранение…' : 'Одобрить'}
                  </button>
                  <button
                    type="button"
                    className="secondary"
                    disabled={busy}
                    onClick={() => void handleDecide(item, 'reject')}
                  >
                    Отклонить
                  </button>
                  {reason.trim().length === 0 ? (
                    <span className="meta">Для отклонения нужна причина.</span>
                  ) : null}
                </div>

                {reworkOpen ? (
                  <div className="rework-block">
                    <h4>Rework: новая версия</h4>
                    <p className="meta">
                      Новая версия получит новый manifest; текущая версия и её ревью останутся
                      без изменений. Изменение AI-части — новый job.
                    </p>
                    <MediaSelectionFields
                      templates={catalog.templates}
                      tracks={catalog.tracks}
                      loading={catalog.loading}
                      error={catalog.error}
                      templateKeyValue={reworkTemplateKey}
                      onTemplateKeyChange={setReworkTemplateKey}
                      musicTrackId={reworkMusicTrackId}
                      onMusicTrackIdChange={setReworkMusicTrackId}
                      fallbackTemplate={{
                        id: item.template_id,
                        version: item.template_version,
                        title: 'Шаблон версии',
                      }}
                      disabled={reworkBusy}
                      idPrefix={`review-rework-${item.draft_version_id}`}
                    />
                    {catalog.error ? (
                      <button type="button" className="secondary" onClick={catalog.reload}>
                        Обновить шаблоны и музыку
                      </button>
                    ) : null}
                    {reworkError ? <ErrorNotice error={reworkError} /> : null}
                    <div className="form-actions">
                      <button
                        type="button"
                        className="primary"
                        disabled={reworkBusy}
                        onClick={() => void handleRework()}
                      >
                        {reworkBusy ? 'Создание версии…' : 'Создать новую версию'}
                      </button>
                    </div>
                  </div>
                ) : null}
              </article>
            );
          })}
        </div>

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
    </>
  );
}
