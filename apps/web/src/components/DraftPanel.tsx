import { useEffect, useMemo, useRef, useState } from 'react';
import type {
  DraftDto,
  DraftVersionDto,
  ExportResponseDto,
  RenderAcceptedDto,
} from '@reels/api-client';
import { api } from '../lib/api';
import { toUiError, type UiError } from '../lib/errors';
import { useMediaCatalog } from '../lib/media-catalog';
import {
  buildRenderRequest,
  compositionTypeLabel,
  draftHasActiveVersions,
  draftStatusLabel,
  fileAvailableLabel,
  formatDimensions,
  formatDurationSec,
  parseTemplateKey,
  templateKey,
  variantLabel,
  versionHasFiles,
} from '../lib/media';
import { formatDateTime } from '../lib/format';
import { newIdempotencyKey } from '../lib/idempotency';
import type { Job, UserRole } from '../lib/types';
import { DraftPreview } from './DraftPreview';
import { ErrorNotice } from './ErrorNotice';
import { MediaSelectionFields } from './MediaSelectionFields';

interface DraftPanelProps {
  job: Job;
  role: UserRole;
}

const POLL_MS = 2500;

interface PendingAction {
  signature: string;
  key: string;
}

function manifestSummary(manifest: Record<string, unknown>): string | null {
  const schemaVersion = typeof manifest.schema_version === 'string' ? manifest.schema_version : null;
  const engine =
    typeof manifest.engine === 'string'
      ? manifest.engine
      : schemaVersion === 'render-manifest.v1'
        ? 'ffmpeg'
        : null;
  const compositionType =
    typeof manifest.composition_type === 'string' ? manifest.composition_type : null;
  if (!schemaVersion && !engine && !compositionType) return null;
  const parts: string[] = [];
  if (schemaVersion) parts.push(schemaVersion);
  if (engine) parts.push(`движок: ${engine}`);
  if (compositionType) {
    parts.push(`тип: ${compositionTypeLabel(compositionType)} (${compositionType})`);
  }
  return parts.join(' · ');
}

export function DraftPanel({ job, role }: DraftPanelProps) {
  const catalog = useMediaCatalog();

  // Выбор шаблона/трека для первого рендера. По умолчанию — шаблон и версия из снимка job.
  const [templateKeyValue, setTemplateKeyValue] = useState(() =>
    templateKey(job.template.id, job.template.version),
  );
  const [musicTrackId, setMusicTrackId] = useState('');

  const [drafts, setDrafts] = useState<DraftDto[] | null>(null);
  const [draftsLoading, setDraftsLoading] = useState(false);
  const [draftsError, setDraftsError] = useState<UiError | null>(null);
  const [refreshNonce, setRefreshNonce] = useState(0);

  const [renderBusy, setRenderBusy] = useState(false);
  const [renderError, setRenderError] = useState<UiError | null>(null);
  const [renderNotice, setRenderNotice] = useState<RenderAcceptedDto | null>(null);
  const pendingRenderRef = useRef<PendingAction | null>(null);

  const [reworkTarget, setReworkTarget] = useState<DraftVersionDto | null>(null);
  const [reworkTemplateKey, setReworkTemplateKey] = useState('');
  const [reworkMusicTrackId, setReworkMusicTrackId] = useState('');
  const [reworkBusy, setReworkBusy] = useState(false);
  const [reworkError, setReworkError] = useState<UiError | null>(null);
  const [reworkNotice, setReworkNotice] = useState<RenderAcceptedDto | null>(null);
  const pendingReworkRef = useRef<PendingAction | null>(null);

  const [exportBusyKey, setExportBusyKey] = useState<string | null>(null);
  const [exportErrors, setExportErrors] = useState<Record<string, UiError>>({});
  const [exportResults, setExportResults] = useState<Record<string, ExportResponseDto>>({});
  const pendingExportRef = useRef<Record<string, PendingAction>>({});

  const [downloadBusyKey, setDownloadBusyKey] = useState<string | null>(null);
  const [previewBusyKey, setPreviewBusyKey] = useState<string | null>(null);
  const [previewError, setPreviewError] = useState<UiError | null>(null);
  const [fileNotice, setFileNotice] = useState<string | null>(null);
  const [preview, setPreview] = useState<{ url: string; label: string } | null>(null);

  useEffect(() => {
    if (job.status !== 'succeeded') {
      setDrafts(null);
      setDraftsError(null);
      setDraftsLoading(false);
      return;
    }
    let cancelled = false;
    setDraftsLoading(true);
    setDraftsError(null);
    void api
      .listJobDrafts(job.id)
      .then((response) => {
        if (cancelled) return;
        setDrafts(response.items);
      })
      .catch((cause: unknown) => {
        if (cancelled) return;
        setDraftsError(toUiError(cause));
      })
      .finally(() => {
        if (!cancelled) setDraftsLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [job.id, job.status, refreshNonce]);

  const hasActiveVersions = useMemo(
    () => (drafts ? draftHasActiveVersions(drafts) : false),
    [drafts],
  );

  useEffect(() => {
    if (!hasActiveVersions) return;
    const timer = window.setTimeout(() => setRefreshNonce((value) => value + 1), POLL_MS);
    return () => window.clearTimeout(timer);
  }, [hasActiveVersions, refreshNonce]);

  useEffect(() => {
    if (!preview) return;
    const url = preview.url;
    return () => URL.revokeObjectURL(url);
  }, [preview]);

  if (job.status !== 'succeeded') return null;

  function refresh(): void {
    setRefreshNonce((value) => value + 1);
  }

  function buildBody(templateKeyValueValue: string, trackId: string) {
    const parsed = parseTemplateKey(templateKeyValueValue);
    if (!parsed) return null;
    return buildRenderRequest({
      templateId: parsed.id,
      templateVersion: parsed.version,
      musicTrackId: trackId.length > 0 ? trackId : null,
    });
  }

  async function handleRender(): Promise<void> {
    if (renderBusy) return;
    setRenderError(null);
    setRenderNotice(null);
    const body = buildBody(templateKeyValue, musicTrackId);
    if (!body) {
      setRenderError({ message: 'Выберите шаблон для рендера.' });
      return;
    }
    const signature = JSON.stringify({ job_id: job.id, body });
    const pending = pendingRenderRef.current;
    const key = pending && pending.signature === signature ? pending.key : newIdempotencyKey();
    pendingRenderRef.current = { signature, key };

    setRenderBusy(true);
    try {
      const accepted = await api.renderJob(job.id, body, key);
      pendingRenderRef.current = null;
      setRenderNotice(accepted);
      refresh();
    } catch (cause: unknown) {
      const ui = toUiError(cause);
      if (ui.status !== undefined) pendingRenderRef.current = null;
      setRenderError(ui);
    } finally {
      setRenderBusy(false);
    }
  }

  function openRework(version: DraftVersionDto): void {
    const trackStillActive =
      version.music_track_id !== null &&
      catalog.tracks.some((track) => track.id === version.music_track_id);
    setReworkTarget(version);
    setReworkTemplateKey(templateKey(version.template_id, version.template_version));
    setReworkMusicTrackId(trackStillActive ? (version.music_track_id ?? '') : '');
    setReworkError(null);
    setReworkNotice(null);
  }

  function closeRework(): void {
    setReworkTarget(null);
    setReworkError(null);
    setReworkNotice(null);
    pendingReworkRef.current = null;
  }

  async function handleRework(): Promise<void> {
    if (!reworkTarget || reworkBusy) return;
    setReworkError(null);
    setReworkNotice(null);
    const body = buildBody(reworkTemplateKey, reworkMusicTrackId);
    if (!body) {
      setReworkError({ message: 'Выберите шаблон для новой версии.' });
      return;
    }
    const signature = JSON.stringify({ draft_id: reworkTarget.draft_id, body });
    const pending = pendingReworkRef.current;
    const key = pending && pending.signature === signature ? pending.key : newIdempotencyKey();
    pendingReworkRef.current = { signature, key };

    setReworkBusy(true);
    try {
      const accepted = await api.createDraftVersion(reworkTarget.draft_id, body, key);
      pendingReworkRef.current = null;
      setReworkNotice(accepted);
      setReworkTarget(null);
      refresh();
    } catch (cause: unknown) {
      const ui = toUiError(cause);
      if (ui.status !== undefined) pendingReworkRef.current = null;
      setReworkError(ui);
    } finally {
      setReworkBusy(false);
    }
  }

  async function handleExport(
    draftId: string,
    version: number,
    variant: 'with_music' | 'without_music' | null,
  ): Promise<void> {
    const versionKey = `${draftId}:${version}`;
    if (exportBusyKey !== null) return;
    setExportErrors((previous) => {
      const next = { ...previous };
      delete next[versionKey];
      return next;
    });
    setFileNotice(null);
    setPreviewError(null);

    const signature = JSON.stringify({
      draft_id: draftId,
      version,
      variant: variant ?? 'all',
    });
    const targetKey = `${versionKey}:${variant ?? 'all'}`;
    const pending = pendingExportRef.current[targetKey];
    const key = pending && pending.signature === signature ? pending.key : newIdempotencyKey();
    pendingExportRef.current[targetKey] = { signature, key };

    setExportBusyKey(versionKey);
    try {
      const body = variant ? { variant } : {};
      const result = await api.exportDraftVersion(draftId, version, body, key);
      delete pendingExportRef.current[targetKey];
      setExportResults((previous) => ({ ...previous, [versionKey]: result }));
    } catch (cause: unknown) {
      const ui = toUiError(cause);
      if (ui.status !== undefined) delete pendingExportRef.current[targetKey];
      setExportErrors((previous) => ({ ...previous, [versionKey]: ui }));
    } finally {
      setExportBusyKey(null);
    }
  }

  async function handlePreview(exportId: string, variant: string): Promise<void> {
    if (previewBusyKey !== null) return;
    setPreviewError(null);
    setFileNotice(null);
    setPreviewBusyKey(exportId);
    try {
      const blob = await api.downloadExport(exportId, variant === 'with_music' ? 'with_music' : 'without_music');
      const url = URL.createObjectURL(blob);
      setPreview({ url, label: variantLabel(variant) });
    } catch (cause: unknown) {
      setPreviewError(toUiError(cause));
    } finally {
      setPreviewBusyKey(null);
    }
  }

  async function handleDownload(exportId: string, variant: string): Promise<void> {
    if (downloadBusyKey !== null) return;
    setPreviewError(null);
    setFileNotice(null);
    setDownloadBusyKey(exportId);
    try {
      const blob = await api.downloadExport(exportId, variant === 'with_music' ? 'with_music' : 'without_music');
      const url = URL.createObjectURL(blob);
      const link = window.document.createElement('a');
      link.href = url;
      link.download = `draft-${variant}.mp4`;
      window.document.body.appendChild(link);
      link.click();
      link.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
      setFileNotice(`Файл (${variantLabel(variant)}) скачан.`);
    } catch (cause: unknown) {
      setPreviewError(toUiError(cause));
    } finally {
      setDownloadBusyKey(null);
    }
  }

  const fallbackTemplate = useMemo(
    () => ({
      id: job.template.id,
      version: job.template.version,
      title: job.template.title,
      compositionType:
        catalog.templates.find((template) => template.id === job.template.id)?.composition_type ??
        null,
    }),
    [job.template.id, job.template.version, job.template.title, catalog.templates],
  );

  return (
    <section className="panel" aria-labelledby="draft-panel-title">
      <h3 id="draft-panel-title">Рендер, черновик и версии</h3>
      <p className="meta">
        Подтверждение раскадровки и рендер выполняются явно. Версии неизменяемы: новая версия —
        новая запись, старые версии и ревью сохраняются. Ревью (approve/reject) выполняет
        владелец в разделе «Ревью»; автор не одобряет свой черновик.
        {role === 'owner' ? ' Вы владелец: очередь ревью доступна в разделе «Ревью».' : ''}
      </p>

      <h4>Подтвердить раскадровку и запустить рендер</h4>
      <MediaSelectionFields
        templates={catalog.templates}
        tracks={catalog.tracks}
        loading={catalog.loading}
        error={catalog.error}
        templateKeyValue={templateKeyValue}
        onTemplateKeyChange={setTemplateKeyValue}
        musicTrackId={musicTrackId}
        onMusicTrackIdChange={setMusicTrackId}
        fallbackTemplate={fallbackTemplate}
        disabled={renderBusy}
        idPrefix="render"
      />
      {catalog.error ? (
        <button type="button" className="secondary" onClick={catalog.reload}>
          Обновить шаблоны и музыку
        </button>
      ) : null}
      {renderNotice ? (
        <div className="notice notice-success inline-notice" role="status">
          Рендер принят: draft_id: <code>{renderNotice.draft_id}</code> · draft_version_id:{' '}
          <code>{renderNotice.draft_version_id}</code> · статус {draftStatusLabel(renderNotice.status)}{' '}
          · trace_id: <code>{renderNotice.trace_id}</code>
        </div>
      ) : null}
      {renderError ? <ErrorNotice error={renderError} /> : null}
      <div className="form-actions">
        <button type="button" className="primary" disabled={renderBusy} onClick={() => void handleRender()}>
          {renderBusy ? 'Запуск рендера…' : 'Подтвердить раскадровку и запустить рендер'}
        </button>
        <span className="meta">
          Рендер идёт в worker; статус версии обновляется автоматически. Повтор с тем же ключом
          не создаёт дубль.
        </span>
      </div>
      {reworkNotice ? (
        <div className="notice notice-success inline-notice" role="status">
          Новая версия принята: draft_version_id: <code>{reworkNotice.draft_version_id}</code> · статус{' '}
          {draftStatusLabel(reworkNotice.status)} · trace_id: <code>{reworkNotice.trace_id}</code>
        </div>
      ) : null}

      <h4>Черновики job</h4>
      {draftsError ? (
        <ErrorNotice error={draftsError}>
          <button type="button" className="secondary" onClick={refresh} disabled={draftsLoading}>
            Повторить
          </button>
        </ErrorNotice>
      ) : null}
      {drafts === null && draftsError === null ? <p className="meta">Загрузка черновиков…</p> : null}
      {drafts !== null && drafts.length === 0 ? (
        <p className="meta">
          Черновиков пока нет. Подтвердите раскадровку и запустите первый рендер.
        </p>
      ) : null}
      {drafts !== null && drafts.length > 0 && hasActiveVersions ? (
        <p className="meta">Есть версии в рендере. Статус обновляется автоматически.</p>
      ) : null}

      <div className="stack">
        {(drafts ?? []).map((draft) => (
          <article key={draft.id} className="draft-card">
            <div className="row">
              <strong>Черновик</strong>
              <span className="meta">
                job_id: <code>{draft.job_id}</code> · draft_id: <code>{draft.id}</code>
              </span>
            </div>
            <div className="meta">
              Шаблон: <code>{draft.template_id}</code> v{draft.template_version} · создан:{' '}
              {formatDateTime(draft.created_at)}
            </div>
            <div className="stack">
              {draft.versions.map((version) => {
                const versionKey = `${draft.id}:${version.version}`;
                const exportResult = exportResults[versionKey];
                const exportError = exportErrors[versionKey];
                const exportActive = exportBusyKey === versionKey;
                const isReworkOpen =
                  reworkTarget !== null &&
                  reworkTarget.draft_id === draft.id &&
                  reworkTarget.version === version.version;
                const track = version.music_track_id
                  ? catalog.tracks.find((item) => item.id === version.music_track_id)
                  : null;
                return (
                  <article key={version.id} className="version-card">
                    <div className="row">
                      <strong>v{version.version}</strong>
                      <span className={`status status-${version.status}`}>
                        {draftStatusLabel(version.status)}
                      </span>
                      <span className="tag">
                        {version.music_track_id ? (track ? `трек: ${track.title}` : 'трек выбран') : 'без музыки'}
                      </span>
                      {version.parent_version_id ? (
                        <span className="meta">родитель: <code>{version.parent_version_id}</code></span>
                      ) : null}
                    </div>
                    <div className="meta">
                      Шаблон: v{version.template_version} · длительность:{' '}
                      {formatDurationSec(version.duration_sec)} · формат:{' '}
                      {formatDimensions(version.width, version.height)} ·{' '}
                      {version.fps !== null ? `${version.fps} fps` : 'fps —'} · кодек:{' '}
                      {version.codec ?? '—'} · аудио:{' '}
                      {version.audio === null ? '—' : version.audio ? 'есть' : 'нет'}
                    </div>
                    {manifestSummary(version.manifest) ? (
                      <div className="meta">Manifest: {manifestSummary(version.manifest)}</div>
                    ) : null}
                    <div className="meta">
                      Файлы: без музыки — {fileAvailableLabel(version.without_music.available)}
                      {version.without_music.checksum ? (
                        <>
                          {' '}
                          (<code>{version.without_music.checksum}</code>)
                        </>
                      ) : null}
                      ; с музыкой — {fileAvailableLabel(version.with_music.available)}
                      {version.with_music.checksum ? (
                        <>
                          {' '}
                          (<code>{version.with_music.checksum}</code>)
                        </>
                      ) : null}
                    </div>
                    <div className="meta">
                      trace_id: <code>{version.trace_id}</code> · создана:{' '}
                      {formatDateTime(version.created_at)}
                      {version.error_code ? (
                        <>
                          {' '}
                          · ошибка: <code>{version.error_code}</code>
                        </>
                      ) : null}
                      {version.decision ? (
                        <>
                          {' '}
                          · решение: {version.decision}
                          {version.decision_reason ? ` (${version.decision_reason})` : ''}
                        </>
                      ) : null}
                    </div>
                    {version.error_message ? (
                      <p className="notice notice-error inline-notice" role="status">
                        {version.error_message}
                      </p>
                    ) : null}
                    {version.status === 'failed' ? (
                      <p className="meta">
                        Ошибка рендера не оставляет версию в processing. Повтор — новой версией
                        (rework), старая версия сохраняется.
                      </p>
                    ) : null}
                    {version.status === 'ready' ? (
                      <p className="meta">
                        Версия готова и ожидает ревью владельца. Доступен read-only предпросмотр до
                        approve; скачивание и экспорт — только после approve.
                      </p>
                    ) : null}
                    {version.status === 'rejected' ? (
                      <p className="meta">
                        Версия отклонена. Исправление — новой версией (rework), старая версия и
                        ревью сохраняются. Предпросмотр доступен для истории версии.
                      </p>
                    ) : null}

                    <DraftPreview version={version} />

                    <details className="manifest-details">
                      <summary>RenderManifest (метаданные снимка)</summary>
                      <pre className="json-block">{JSON.stringify(version.manifest, null, 2)}</pre>
                    </details>

                    {version.status === 'approved' && versionHasFiles(version) ? (
                      <div className="export-block">
                        <h4>Экспорт одобренной версии</h4>
                        <p className="meta">
                          Экспорт 9:16 с музыкой/без — только для одобренной версии; файлы
                          выдаются через API (приватный bucket). Доступны только фактически
                          созданные варианты.
                        </p>
                        <div className="row">
                          <button
                            type="button"
                            className="primary"
                            disabled={exportActive}
                            onClick={() => void handleExport(draft.id, version.version, null)}
                          >
                            {exportActive ? 'Экспорт…' : 'Экспортировать все доступные'}
                          </button>
                          {version.without_music.available ? (
                            <button
                              type="button"
                              className="secondary"
                              disabled={exportActive}
                              onClick={() =>
                                void handleExport(draft.id, version.version, 'without_music')
                              }
                            >
                              Экспорт без музыки
                            </button>
                          ) : null}
                          {version.with_music.available ? (
                            <button
                              type="button"
                              className="secondary"
                              disabled={exportActive}
                              onClick={() => void handleExport(draft.id, version.version, 'with_music')}
                            >
                              Экспорт с музыкой
                            </button>
                          ) : null}
                        </div>
                        {exportError ? <ErrorNotice error={exportError} /> : null}
                        {exportResult ? (
                          <div className="notice notice-success inline-notice" role="status">
                            Экспорт готов. trace_id: <code>{exportResult.trace_id}</code>
                            <ul className="plain-list">
                              {exportResult.variants.map((variant) => (
                                <li key={variant.export_id}>
                                  {variantLabel(variant.variant)} · export_id:{' '}
                                  <code>{variant.export_id}</code> · checksum:{' '}
                                  <code>{variant.checksum}</code> ·{' '}
                                  {formatDateTime(variant.created_at)}{' '}
                                  <button
                                    type="button"
                                    className="secondary"
                                    disabled={previewBusyKey !== null}
                                    onClick={() =>
                                      void handlePreview(variant.export_id, variant.variant)
                                    }
                                  >
                                    {previewBusyKey === variant.export_id
                                      ? 'Загрузка…'
                                      : 'Предпросмотр'}
                                  </button>{' '}
                                  <button
                                    type="button"
                                    className="secondary"
                                    disabled={downloadBusyKey !== null}
                                    onClick={() =>
                                      void handleDownload(variant.export_id, variant.variant)
                                    }
                                  >
                                    {downloadBusyKey === variant.export_id
                                      ? 'Скачивание…'
                                      : 'Скачать'}
                                  </button>
                                </li>
                              ))}
                            </ul>
                          </div>
                        ) : null}
                      </div>
                    ) : version.status === 'approved' && !versionHasFiles(version) ? (
                      <p className="meta">
                        Версия одобрена, но файлы для экспорта отсутствуют — экспорт недоступен.
                      </p>
                    ) : (
                      <p className="meta">
                        Предпросмотр доступен в блоке выше; скачивание и экспорт — только после
                        approve владельцем. Для готовой версии откройте раздел «Ревью».
                      </p>
                    )}

                    <div className="row">
                      {version.status !== 'pending' && version.status !== 'rendering' ? (
                        <button
                          type="button"
                          className="secondary"
                          disabled={reworkBusy}
                          onClick={() =>
                            isReworkOpen ? closeRework() : openRework(version)
                          }
                        >
                          {isReworkOpen ? 'Скрыть форму rework' : 'Rework — новая версия'}
                        </button>
                      ) : null}
                    </div>

                    {isReworkOpen ? (
                      <div className="rework-block">
                        <h4>Новая версия (rework)</h4>
                        <p className="meta">
                          Новая версия создаётся с новым manifest; старая версия и её ревью не
                          перезаписываются. Изменение AI-части (идея/сценарий/раскадровка) —
                          через новый job, а не rework.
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
                            id: version.template_id,
                            version: version.template_version,
                            title: 'Шаблон версии',
                            compositionType:
                              catalog.templates.find(
                                (template) => template.id === version.template_id,
                              )?.composition_type ?? null,
                          }}
                          disabled={reworkBusy}
                          idPrefix={`rework-${draft.id}-${version.version}`}
                        />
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
                          <button type="button" className="secondary" onClick={closeRework}>
                            Отмена
                          </button>
                        </div>
                      </div>
                    ) : null}
                  </article>
                );
              })}
            </div>
          </article>
        ))}
      </div>

      {previewError ? <ErrorNotice error={previewError} /> : null}
      {fileNotice ? (
        <div className="notice notice-success inline-notice" role="status">
          {fileNotice}
        </div>
      ) : null}
      {preview ? (
        <div className="preview-block">
          <h4>Предпросмотр экспорта ({preview.label})</h4>
          <video className="video-preview" controls src={preview.url}>
            Ваш браузер не поддерживает предпросмотр видео.
          </video>
          <div className="row">
            <button type="button" className="secondary" onClick={() => setPreview(null)}>
              Закрыть предпросмотр
            </button>
          </div>
        </div>
      ) : null}
    </section>
  );
}
