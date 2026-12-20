/**
 * Типизированный клиент Reels Factory.
 * Типы сгенерированы из packages/contracts/openapi.json (openapi-typescript),
 * запросы выполняются через openapi-fetch. Web и mobile не должны иметь
 * собственных DTO — только этот клиент.
 */
import createClient from 'openapi-fetch';
import type { components, paths } from './types.gen';

type Schemas = components['schemas'];

export type LoginDto = Schemas['LoginDto'];
export type LoginResponseDto = Schemas['LoginResponseDto'];
export type UserDto = Schemas['UserDto'];
export type ProfileResponseDto = Schemas['ProfileResponseDto'];
export type TemplateDto = Schemas['TemplateDto'];
export type TemplateListResponseDto = Schemas['TemplateListResponseDto'];
export type CreateJobDto = Schemas['CreateJobDto'];
export type JobAcceptedResponseDto = Schemas['JobAcceptedResponseDto'];
export type JobListResponseDto = Schemas['JobListResponseDto'];
export type JobResponseDto = Schemas['JobResponseDto'];
export type SelectIdeaDto = Schemas['SelectIdeaDto'];
// Sprint 3.5 / F-08: script-first — slot-ready варианты, выбор и ревизия.
export type SelectScriptDto = Schemas['SelectScriptDto'];
export type ReviseScriptDto = Schemas['ReviseScriptDto'];
export type ScriptVariantDto = Schemas['ScriptVariantDto'];
export type ScriptVariantSlotDto = Schemas['ScriptVariantSlotDto'];
export type ScriptRevisionAcceptedDto = Schemas['ScriptRevisionAcceptedDto'];
export type JobEventsResponseDto = Schemas['JobEventsResponseDto'];
export type MetricsResponseDto = Schemas['MetricsResponseDto'];
export type HealthLiveDto = Schemas['HealthLiveDto'];
export type HealthReadyDto = Schemas['HealthReadyDto'];
export type ErrorEnvelopeDto = Schemas['ErrorEnvelopeDto'];
export type JobStatus = JobResponseDto['status'];
// Sprint 2 (аддитивно)
export type AssistantChatRequestDto = Schemas['AssistantChatRequestDto'];
export type AssistantChatResponseDto = Schemas['AssistantChatResponseDto'];
export type PendingActionDecisionDto = Schemas['PendingActionDecisionDto'];
export type PendingActionConfirmResponseDto = Schemas['PendingActionConfirmResponseDto'];
export type AssistantThreadHistoryDto = Schemas['AssistantThreadHistoryDto'];
export type ThreadListResponseDto = Schemas['ThreadListResponseDto'];
export type ThreadSummaryDto = Schemas['ThreadSummaryDto'];
export type RagDocumentDto = Schemas['RagDocumentDto'];
export type RagDocumentListDto = Schemas['RagDocumentListDto'];
export type RagDocumentVersionDto = Schemas['RagDocumentVersionDto'];
export type RagUploadAcceptedDto = Schemas['RagUploadAcceptedDto'];
export type RagReindexAcceptedDto = Schemas['RagReindexAcceptedDto'];
export type ArchiveRagDocumentDto = Schemas['ArchiveRagDocumentDto'];
export type PatchRagDocumentDto = Schemas['PatchRagDocumentDto'];
export type CitationDto = Schemas['CitationDto'];
// Sprint 3 (аддитивно)
export type TemplateSpecInputDto = Schemas['TemplateSpecInputDto'];
export type TemplateSpecDto = Schemas['TemplateSpecDto'];
export type TemplateVersionsResponseDto = Schemas['TemplateVersionsResponseDto'];
export type UpdateTemplateStatusDto = Schemas['UpdateTemplateStatusDto'];
export type MusicTrackDto = Schemas['MusicTrackDto'];
export type MusicListResponseDto = Schemas['MusicListResponseDto'];
export type MusicUploadResponseDto = Schemas['MusicUploadResponseDto'];
export type PatchMusicTrackDto = Schemas['PatchMusicTrackDto'];
export type RenderRequestDto = Schemas['RenderRequestDto'];
export type RenderAcceptedDto = Schemas['RenderAcceptedDto'];
export type DraftDto = Schemas['DraftDto'];
export type DraftVersionDto = Schemas['DraftVersionDto'];
export type DraftsListResponseDto = Schemas['DraftsListResponseDto'];
export type ReviewQueueResponseDto = Schemas['ReviewQueueResponseDto'];
export type ReviewDecisionDto = Schemas['ReviewDecisionDto'];
export type ReviewDecisionResponseDto = Schemas['ReviewDecisionResponseDto'];
export type ExportRequestDto = Schemas['ExportRequestDto'];
export type ExportResponseDto = Schemas['ExportResponseDto'];
export type MonitoringSummaryDto = Schemas['MonitoringSummaryDto'];
export type MonitoringTopResponseDto = Schemas['MonitoringTopResponseDto'];
export type MonitoringRequestsResponseDto = Schemas['MonitoringRequestsResponseDto'];
export type MonitoringRequestDetailDto = Schemas['MonitoringRequestDetailDto'];
export type MonitoringToolCallsResponseDto = Schemas['MonitoringToolCallsResponseDto'];
export type MonitoringTimeseriesResponseDto = Schemas['MonitoringTimeseriesResponseDto'];
export type MonitoringBudgetResponseDto = Schemas['MonitoringBudgetResponseDto'];
export type MonitoringAlertsResponseDto = Schemas['MonitoringAlertsResponseDto'];
export type MonitoringReportsResponseDto = Schemas['MonitoringReportsResponseDto'];
export type MonitoringAskResponseDto = Schemas['MonitoringAskResponseDto'];
export type MonitoringManualReportResponseDto = Schemas['MonitoringManualReportResponseDto'];
// Sprint 3.5 (аддитивно): фиксированные медиа шаблонов и конфиг композиции
// F-16: per-user стилевой профиль (4 шкалы, анкета, варианты, версии)
export type StyleProfileDto = Schemas['StyleProfileDto'];
export type StyleProfileVersionDto = Schemas['StyleProfileVersionDto'];
export type StyleProfileVersionSummaryDto = Schemas['StyleProfileVersionSummaryDto'];
export type StyleProfileResponseDto = Schemas['StyleProfileResponseDto'];
export type StyleProfilePutDto = Schemas['StyleProfilePutDto'];
export type StylePreviewDto = Schemas['StylePreviewDto'];
export type StyleActivateDto = Schemas['StyleActivateDto'];
export type StyleAnswersDto = Schemas['StyleAnswersDto'];
export type StyleVariantsDto = Schemas['StyleVariantsDto'];
export type JobStyleMetadataDto = Schemas['JobStyleMetadataDto'];
// Sprint 3.5 (аддитивно): фиксированные медиа шаблонов и конфиг композиции
export type TemplateMediaDto = Schemas['TemplateMediaDto'];
export type TemplateMediaListResponseDto = Schemas['TemplateMediaListResponseDto'];
export type TemplateMediaUploadResponseDto = Schemas['TemplateMediaUploadResponseDto'];
export type PatchTemplateMediaDto = Schemas['PatchTemplateMediaDto'];
export type TemplateCompositionInputDto = Schemas['TemplateCompositionInputDto'];
export type CompositionSceneInputDto = Schemas['CompositionSceneInputDto'];
export type CompositionMediaInputDto = Schemas['CompositionMediaInputDto'];
export type CompositionTextInputDto = Schemas['CompositionTextInputDto'];
export type CompositionBackgroundInputDto = Schemas['CompositionBackgroundInputDto'];
export type { paths, components } from './types.gen';

export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    readonly traceId: string,
    readonly details?: Record<string, unknown>,
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

export interface ApiClientOptions {
  /** Например https://<домен>/api (Caddy strip prefix) или http://localhost:3000 */
  baseUrl: string;
  /** Стартовый JWT; далее можно менять через setToken. */
  token?: string | null;
  /** Для тестов/нестандартного fetch. */
  fetch?: typeof fetch;
}

export interface ListJobsParams {
  status?: JobResponseDto['status'];
  cursor?: string;
  limit?: number;
}

export interface ListRagDocumentsParams {
  status?: RagDocumentDto['status'];
  cursor?: string;
  limit?: number;
}

export interface ThreadListParams {
  cursor?: string;
  limit?: number;
}

/** Поля multipart-загрузки RAG-документа (файл добавляется в FormData). */
export interface RagUploadFields {
  file: Blob;
  title: string;
  author: string;
  language: string;
  version: string;
  rights_basis: string;
  rights_confirmed: 'true';
  no_personal_data: 'true';
  tags?: string[];
}

export function buildRagUploadForm(fields: RagUploadFields): FormData {
  const form = new FormData();
  form.append('file', fields.file);
  form.append('title', fields.title);
  form.append('author', fields.author);
  form.append('language', fields.language);
  form.append('version', fields.version);
  form.append('rights_basis', fields.rights_basis);
  form.append('rights_confirmed', fields.rights_confirmed);
  form.append('no_personal_data', fields.no_personal_data);
  if (fields.tags && fields.tags.length > 0) form.append('tags', JSON.stringify(fields.tags));
  return form;
}

export interface MetricsParams {
  from?: string;
  to?: string;
}

export interface ApiClient {
  setToken(token: string | null): void;
  login(body: LoginDto): Promise<LoginResponseDto>;
  getMe(): Promise<UserDto>;
  getProfile(): Promise<ProfileResponseDto>;
  // F-16: только свой стилевой профиль
  getStyleProfile(): Promise<StyleProfileResponseDto>;
  putStyleProfile(body: StyleProfilePutDto): Promise<StyleProfileResponseDto>;
  previewStyleProfile(body?: StylePreviewDto): Promise<StyleProfileResponseDto>;
  activateStyleProfile(body: StyleActivateDto): Promise<StyleProfileResponseDto>;
  listTemplates(): Promise<TemplateListResponseDto>;
  getTemplate(id: string): Promise<TemplateDto>;
  createJob(body: CreateJobDto, idempotencyKey: string): Promise<JobAcceptedResponseDto>;
  listJobs(params?: ListJobsParams): Promise<JobListResponseDto>;
  getJob(id: string): Promise<JobResponseDto>;
  selectIdea(jobId: string, ideaId: string, idempotencyKey: string): Promise<JobAcceptedResponseDto>;
  selectScript(jobId: string, variantId: string, idempotencyKey: string): Promise<JobAcceptedResponseDto>;
  reviseScript(
    jobId: string,
    variantId: string,
    prompt: string,
    idempotencyKey: string,
  ): Promise<ScriptRevisionAcceptedDto>;
  getJobEvents(jobId: string): Promise<JobEventsResponseDto>;
  getMetrics(params?: MetricsParams): Promise<MetricsResponseDto>;
  healthLive(): Promise<HealthLiveDto>;
  healthReady(): Promise<HealthReadyDto>;
  // Sprint 2
  assistantChat(body: AssistantChatRequestDto, idempotencyKey: string): Promise<AssistantChatResponseDto>;
  uploadAssistantAttachment(form: FormData, idempotencyKey: string): Promise<RagUploadAcceptedDto>;
  decidePending(
    pendingActionId: string,
    decision: PendingActionDecisionDto['decision'],
  ): Promise<PendingActionConfirmResponseDto>;
  listAssistantThreads(params?: ThreadListParams): Promise<ThreadListResponseDto>;
  getAssistantThread(threadId: string): Promise<AssistantThreadHistoryDto>;
  uploadRagDocument(form: FormData, idempotencyKey: string): Promise<RagUploadAcceptedDto>;
  uploadRagDocumentVersion(documentId: string, form: FormData, idempotencyKey: string): Promise<RagUploadAcceptedDto>;
  listRagDocuments(params?: ListRagDocumentsParams): Promise<RagDocumentListDto>;
  getRagDocument(documentId: string): Promise<RagDocumentDto>;
  downloadRagDocument(documentId: string): Promise<Blob>;
  patchRagDocument(documentId: string, body: PatchRagDocumentDto): Promise<RagDocumentDto>;
  reindexRagDocument(documentId: string): Promise<RagReindexAcceptedDto>;
  reindexAllRag(): Promise<RagReindexAcceptedDto>;
  archiveRagDocument(documentId: string): Promise<ArchiveRagDocumentDto>;
  // Sprint 3: медиа-контур
  listTemplatesByStatus(status?: 'draft' | 'active' | 'archived' | 'all'): Promise<TemplateListResponseDto>;
  createTemplate(body: TemplateSpecInputDto): Promise<TemplateSpecDto>;
  addTemplateVersion(templateId: string, body: TemplateSpecInputDto): Promise<TemplateSpecDto>;
  listTemplateVersions(templateId: string): Promise<TemplateVersionsResponseDto>;
  updateTemplateStatus(templateId: string, status: UpdateTemplateStatusDto['status']): Promise<TemplateDto>;
  listMusicTracks(params?: { status?: MusicTrackDto['status']; cursor?: string; limit?: number }): Promise<MusicListResponseDto>;
  getMusicTrack(trackId: string): Promise<MusicTrackDto>;
  uploadMusicTrack(form: FormData, idempotencyKey: string): Promise<MusicUploadResponseDto>;
  patchMusicTrack(trackId: string, body: PatchMusicTrackDto): Promise<MusicTrackDto>;
  archiveMusicTrack(trackId: string): Promise<MusicTrackDto>;
  downloadMusicTrack(trackId: string): Promise<Blob>;
  renderJob(jobId: string, body: RenderRequestDto, idempotencyKey: string): Promise<RenderAcceptedDto>;
  listJobDrafts(jobId: string): Promise<DraftsListResponseDto>;
  getDraft(draftId: string): Promise<DraftDto>;
  createDraftVersion(draftId: string, body: RenderRequestDto, idempotencyKey: string): Promise<RenderAcceptedDto>;
  getDraftVersion(draftId: string, version: number): Promise<DraftVersionDto>;
  previewDraftVersion(
    draftId: string,
    version: number,
    variant?: 'with_music' | 'without_music',
  ): Promise<Blob>;
  listReviewQueue(params?: { cursor?: string; limit?: number }): Promise<ReviewQueueResponseDto>;
  decideReview(
    draftVersionId: string,
    body: ReviewDecisionDto,
    idempotencyKey?: string,
  ): Promise<ReviewDecisionResponseDto>;
  exportDraftVersion(
    draftId: string,
    version: number,
    body: ExportRequestDto,
    idempotencyKey: string,
  ): Promise<ExportResponseDto>;
  downloadExport(exportId: string, variant?: 'with_music' | 'without_music'): Promise<Blob>;
  // Sprint 3: read-only monitoring API
  monitoringSummary(params?: { from?: string; to?: string }): Promise<MonitoringSummaryDto>;
  monitoringTop(params?: {
    metric?: 'cost' | 'latency';
    kind?: 'job' | 'assistant' | 'rag_chat';
    from?: string;
    to?: string;
    limit?: number;
  }): Promise<MonitoringTopResponseDto>;
  monitoringRequests(params?: {
    from?: string;
    to?: string;
    kind?: 'job' | 'assistant' | 'rag_chat';
    status?: string;
    error_code?: string;
    sort?: 'created_at' | 'cost' | 'latency';
    order?: 'asc' | 'desc';
    cursor?: string;
    limit?: number;
  }): Promise<MonitoringRequestsResponseDto>;
  monitoringRequestDetail(id: string): Promise<MonitoringRequestDetailDto>;
  monitoringToolCalls(params?: { from?: string; to?: string; tool?: string }): Promise<MonitoringToolCallsResponseDto>;
  monitoringTimeseries(params: {
    metric: 'cost' | 'requests' | 'tokens' | 'errors';
    from?: string;
    to?: string;
    step?: number;
  }): Promise<MonitoringTimeseriesResponseDto>;
  monitoringBudget(scope?: 'daily' | 'job'): Promise<MonitoringBudgetResponseDto>;
  monitoringAlerts(): Promise<MonitoringAlertsResponseDto>;
  monitoringReports(): Promise<MonitoringReportsResponseDto>;
  monitoringAsk(body: { question: string; from?: string; to?: string }): Promise<MonitoringAskResponseDto>;
  monitoringManualReport(
    body: { from?: string; to?: string },
    idempotencyKey: string,
  ): Promise<MonitoringManualReportResponseDto>;
  // Sprint 3.5: owner-only фиксированные медиа шаблонов
  uploadTemplateMedia(form: FormData, idempotencyKey: string): Promise<TemplateMediaUploadResponseDto>;
  listTemplateMedia(params?: {
    kind?: TemplateMediaDto['kind'];
    status?: TemplateMediaDto['status'];
    cursor?: string;
    limit?: number;
  }): Promise<TemplateMediaListResponseDto>;
  getTemplateMedia(mediaId: string): Promise<TemplateMediaDto>;
  patchTemplateMedia(mediaId: string, body: PatchTemplateMediaDto): Promise<TemplateMediaDto>;
  downloadTemplateMedia(mediaId: string): Promise<Blob>;
  /** ADR-025: job-scoped пример файла storyboard.v3 (owner или author этого job). */
  downloadStoryboardAsset(jobId: string, assetId: string): Promise<Blob>;
}

function newIdempotencyKey(): string {
  const cryptoObj = (globalThis as { crypto?: { randomUUID?: () => string } }).crypto;
  if (cryptoObj && typeof cryptoObj.randomUUID === 'function') return cryptoObj.randomUUID();
  return `review-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`;
}

export function isErrorEnvelope(value: unknown): value is ErrorEnvelopeDto {
  if (!value || typeof value !== 'object') return false;
  const error = (value as { error?: unknown }).error;
  if (!error || typeof error !== 'object') return false;
  const e = error as { code?: unknown; message?: unknown; trace_id?: unknown };
  return typeof e.code === 'string' && typeof e.message === 'string' && typeof e.trace_id === 'string';
}

interface FetchResult {
  data?: unknown;
  error?: unknown;
  response: Response;
}

async function unwrap<T>(resultPromise: Promise<FetchResult>): Promise<T> {
  const result = await resultPromise;
  if (result.response.ok && result.data !== undefined) {
    return result.data as T;
  }
  if (isErrorEnvelope(result.error)) {
    throw new ApiError(
      result.response.status,
      result.error.error.code,
      result.error.error.message,
      result.error.error.trace_id,
      result.error.error.details,
    );
  }
  const traceId = result.response.headers.get('x-trace-id') ?? 'unknown';
  throw new ApiError(
    result.response.status,
    'UNKNOWN_ERROR',
    `Неожиданный ответ API (HTTP ${result.response.status})`,
    traceId,
  );
}

export function createApiClient(options: ApiClientOptions): ApiClient {
  const baseUrl = options.baseUrl.replace(/\/+$/, '');
  const fetchImpl = options.fetch ?? globalThis.fetch;
  let token: string | null = options.token ?? null;

  const client = createClient<paths>({
    baseUrl,
    fetch: (input: RequestInfo | URL, init?: RequestInit) => {
      // openapi-fetch передаёт готовый Request, в котором уже лежат Content-Type
      // и Idempotency-Key. Их нельзя терять: иначе POST получает 415, а
      // идемпотентность ломается. Объединяем заголовки Request и init, затем
      // поверх ставим актуальный Authorization.
      const headers = new Headers(input instanceof Request ? input.headers : undefined);
      if (init?.headers) {
        new Headers(init.headers).forEach((value, key) => headers.set(key, value));
      }
      if (token) headers.set('authorization', `Bearer ${token}`);
      return fetchImpl(input, { ...init, headers });
    },
  });

  const downloadBinary = async (relativeUrl: string): Promise<Blob> => {
    const headers = new Headers();
    if (token) headers.set('authorization', `Bearer ${token}`);
    const response = await fetchImpl(`${baseUrl}${relativeUrl}`, { method: 'GET', headers });
    if (!response.ok) {
      let body: unknown;
      try {
        body = await response.json();
      } catch {
        body = undefined;
      }
      if (isErrorEnvelope(body)) {
        throw new ApiError(
          response.status,
          body.error.code,
          body.error.message,
          body.error.trace_id,
          body.error.details,
        );
      }
      throw new ApiError(response.status, 'UNKNOWN_ERROR', `Неожиданный ответ API (HTTP ${response.status})`, 'unknown');
    }
    return response.blob();
  };

  return {
    setToken(next: string | null) {
      token = next;
    },
    login(body) {
      return unwrap<LoginResponseDto>(client.POST('/v1/auth/login', { body }));
    },
    getMe() {
      return unwrap<UserDto>(client.GET('/v1/me'));
    },
    getProfile() {
      return unwrap<ProfileResponseDto>(client.GET('/v1/profile'));
    },
    getStyleProfile() {
      return unwrap<StyleProfileResponseDto>(client.GET('/v1/me/style-profile'));
    },
    putStyleProfile(body) {
      return unwrap<StyleProfileResponseDto>(client.PUT('/v1/me/style-profile', { body }));
    },
    previewStyleProfile(body) {
      return unwrap<StyleProfileResponseDto>(
        client.POST('/v1/me/style-profile/preview', { body: body ?? {} }),
      );
    },
    activateStyleProfile(body) {
      return unwrap<StyleProfileResponseDto>(client.POST('/v1/me/style-profile/activate', { body }));
    },
    listTemplates() {
      return unwrap<TemplateListResponseDto>(client.GET('/v1/templates'));
    },
    getTemplate(id) {
      return unwrap<TemplateDto>(client.GET('/v1/templates/{id}', { params: { path: { id } } }));
    },
    createJob(body, idempotencyKey) {
      return unwrap<JobAcceptedResponseDto>(
        client.POST('/v1/jobs', { body, params: { header: { 'Idempotency-Key': idempotencyKey } } }),
      );
    },
    listJobs(params) {
      return unwrap<JobListResponseDto>(
        client.GET('/v1/jobs', {
          params: {
            query: {
              status: params?.status,
              cursor: params?.cursor,
              limit: params?.limit,
            },
          },
        }),
      );
    },
    getJob(id) {
      return unwrap<JobResponseDto>(client.GET('/v1/jobs/{id}', { params: { path: { id } } }));
    },
    selectIdea(jobId, ideaId, idempotencyKey) {
      return unwrap<JobAcceptedResponseDto>(
        client.POST('/v1/jobs/{id}/select-idea', {
          params: { path: { id: jobId }, header: { 'Idempotency-Key': idempotencyKey } },
          body: { idea_id: ideaId },
        }),
      );
    },
    selectScript(jobId, variantId, idempotencyKey) {
      return unwrap<JobAcceptedResponseDto>(
        client.POST('/v1/jobs/{id}/select-script', {
          params: { path: { id: jobId }, header: { 'Idempotency-Key': idempotencyKey } },
          body: { variant_id: variantId },
        }),
      );
    },
    reviseScript(jobId, variantId, prompt, idempotencyKey) {
      return unwrap<ScriptRevisionAcceptedDto>(
        client.POST('/v1/jobs/{id}/script-variants/{variantId}/revise', {
          params: { path: { id: jobId, variantId }, header: { 'Idempotency-Key': idempotencyKey } },
          body: { prompt },
        }),
      );
    },
    getJobEvents(jobId) {
      return unwrap<JobEventsResponseDto>(client.GET('/v1/jobs/{id}/events', { params: { path: { id: jobId } } }));
    },
    getMetrics(params) {
      return unwrap<MetricsResponseDto>(
        client.GET('/v1/admin/metrics', { params: { query: { from: params?.from, to: params?.to } } }),
      );
    },
    healthLive() {
      return unwrap<HealthLiveDto>(client.GET('/health/live'));
    },
    healthReady() {
      return unwrap<HealthReadyDto>(client.GET('/health/ready'));
    },
    assistantChat(body, idempotencyKey) {
      return unwrap<AssistantChatResponseDto>(
        client.POST('/v1/assistant/chat', {
          body,
          params: { header: { 'Idempotency-Key': idempotencyKey } },
        }),
      );
    },
    uploadAssistantAttachment(form, idempotencyKey) {
      return unwrap<RagUploadAcceptedDto>(
        client.POST('/v1/assistant/attachments', {
          params: { header: { 'Idempotency-Key': idempotencyKey } },
          body: form as never,
        }),
      );
    },
    decidePending(pendingActionId, decision) {
      return unwrap<PendingActionConfirmResponseDto>(
        client.POST('/v1/assistant/confirmations/{id}', {
          params: { path: { id: pendingActionId } },
          body: { decision },
        }),
      );
    },
    listAssistantThreads(params) {
      return unwrap<ThreadListResponseDto>(
        client.GET('/v1/assistant/threads', {
          params: { query: { cursor: params?.cursor, limit: params?.limit } },
        }),
      );
    },
    getAssistantThread(threadId) {
      return unwrap<AssistantThreadHistoryDto>(
        client.GET('/v1/assistant/threads/{id}', { params: { path: { id: threadId } } }),
      );
    },
    uploadRagDocument(form, idempotencyKey) {
      return unwrap<RagUploadAcceptedDto>(
        client.POST('/v1/knowledge/documents', {
          params: { header: { 'Idempotency-Key': idempotencyKey } },
          body: form as never,
        }),
      );
    },
    uploadRagDocumentVersion(documentId, form, idempotencyKey) {
      return unwrap<RagUploadAcceptedDto>(
        client.POST('/v1/knowledge/documents/{id}/versions', {
          params: { path: { id: documentId }, header: { 'Idempotency-Key': idempotencyKey } },
          body: form as never,
        }),
      );
    },
    listRagDocuments(params) {
      return unwrap<RagDocumentListDto>(
        client.GET('/v1/knowledge/documents', {
          params: {
            query: {
              status: params?.status,
              cursor: params?.cursor,
              limit: params?.limit,
            },
          },
        }),
      );
    },
    getRagDocument(documentId) {
      return unwrap<RagDocumentDto>(
        client.GET('/v1/knowledge/documents/{id}', { params: { path: { id: documentId } } }),
      );
    },
    async downloadRagDocument(documentId) {
      const headers = new Headers();
      if (token) headers.set('authorization', `Bearer ${token}`);
      const response = await fetchImpl(
        `${baseUrl}/v1/knowledge/documents/${encodeURIComponent(documentId)}/file`,
        { method: 'GET', headers },
      );
      if (!response.ok) {
        let body: unknown;
        try {
          body = await response.json();
        } catch {
          body = undefined;
        }
        if (isErrorEnvelope(body)) {
          throw new ApiError(
            response.status,
            body.error.code,
            body.error.message,
            body.error.trace_id,
            body.error.details,
          );
        }
        throw new ApiError(response.status, 'UNKNOWN_ERROR', `Неожиданный ответ API (HTTP ${response.status})`, 'unknown');
      }
      return response.blob();
    },
    patchRagDocument(documentId, body) {
      return unwrap<RagDocumentDto>(
        client.PATCH('/v1/knowledge/documents/{id}', {
          params: { path: { id: documentId } },
          body,
        }),
      );
    },
    reindexRagDocument(documentId) {
      return unwrap<RagReindexAcceptedDto>(
        client.POST('/v1/knowledge/documents/{id}/reindex', { params: { path: { id: documentId } } }),
      );
    },
    reindexAllRag() {
      return unwrap<RagReindexAcceptedDto>(client.POST('/v1/knowledge/reindex'));
    },
    archiveRagDocument(documentId) {
      return unwrap<ArchiveRagDocumentDto>(
        client.DELETE('/v1/knowledge/documents/{id}', { params: { path: { id: documentId } } }),
      );
    },
    // Sprint 3
    listTemplatesByStatus(status) {
      return unwrap<TemplateListResponseDto>(
        client.GET('/v1/templates', { params: { query: { status } } }),
      );
    },
    createTemplate(body) {
      return unwrap<TemplateSpecDto>(client.POST('/v1/templates', { body }));
    },
    addTemplateVersion(templateId, body) {
      return unwrap<TemplateSpecDto>(
        client.POST('/v1/templates/{id}/versions', { params: { path: { id: templateId } }, body }),
      );
    },
    listTemplateVersions(templateId) {
      return unwrap<TemplateVersionsResponseDto>(
        client.GET('/v1/templates/{id}/versions', { params: { path: { id: templateId } } }),
      );
    },
    updateTemplateStatus(templateId, status) {
      return unwrap<TemplateDto>(
        client.PATCH('/v1/templates/{id}', { params: { path: { id: templateId } }, body: { status } }),
      );
    },
    listMusicTracks(params) {
      return unwrap<MusicListResponseDto>(
        client.GET('/v1/music-tracks', {
          params: {
            query: { status: params?.status, cursor: params?.cursor, limit: params?.limit },
          },
        }),
      );
    },
    getMusicTrack(trackId) {
      return unwrap<MusicTrackDto>(client.GET('/v1/music-tracks/{id}', { params: { path: { id: trackId } } }));
    },
    uploadMusicTrack(form, idempotencyKey) {
      return unwrap<MusicUploadResponseDto>(
        client.POST('/v1/music-tracks', {
          params: { header: { 'Idempotency-Key': idempotencyKey } },
          body: form as never,
        }),
      );
    },
    patchMusicTrack(trackId, body) {
      return unwrap<MusicTrackDto>(
        client.PATCH('/v1/music-tracks/{id}', { params: { path: { id: trackId } }, body }),
      );
    },
    archiveMusicTrack(trackId) {
      return unwrap<MusicTrackDto>(client.DELETE('/v1/music-tracks/{id}', { params: { path: { id: trackId } } }));
    },
    downloadMusicTrack(trackId) {
      return downloadBinary(`/v1/music-tracks/${encodeURIComponent(trackId)}/file`);
    },
    renderJob(jobId, body, idempotencyKey) {
      return unwrap<RenderAcceptedDto>(
        client.POST('/v1/jobs/{id}/render', {
          params: { path: { id: jobId }, header: { 'Idempotency-Key': idempotencyKey } },
          body,
        }),
      );
    },
    listJobDrafts(jobId) {
      return unwrap<DraftsListResponseDto>(client.GET('/v1/jobs/{id}/drafts', { params: { path: { id: jobId } } }));
    },
    getDraft(draftId) {
      return unwrap<DraftDto>(client.GET('/v1/drafts/{id}', { params: { path: { id: draftId } } }));
    },
    createDraftVersion(draftId, body, idempotencyKey) {
      return unwrap<RenderAcceptedDto>(
        client.POST('/v1/drafts/{id}/versions', {
          params: { path: { id: draftId }, header: { 'Idempotency-Key': idempotencyKey } },
          body,
        }),
      );
    },
    getDraftVersion(draftId, version) {
      return unwrap<DraftVersionDto>(
        client.GET('/v1/drafts/{id}/versions/{version}', { params: { path: { id: draftId, version } } }),
      );
    },
    previewDraftVersion(draftId, version, variant) {
      const query = variant ? `?variant=${encodeURIComponent(variant)}` : '';
      return downloadBinary(
        `/v1/drafts/${encodeURIComponent(draftId)}/versions/${version}/preview${query}`,
      );
    },
    listReviewQueue(params) {
      return unwrap<ReviewQueueResponseDto>(
        client.GET('/v1/review/queue', { params: { query: { cursor: params?.cursor, limit: params?.limit } } }),
      );
    },
    decideReview(draftVersionId, body, idempotencyKey) {
      // TZ §4: решение по версии идемпотентно по Idempotency-Key. Если вызывающий
      // код ключ не передал (например, одиночный клик в UI), генерируем его на
      // один логический вызов; для retry нужно передавать один и тот же ключ.
      const key = idempotencyKey ?? newIdempotencyKey();
      return unwrap<ReviewDecisionResponseDto>(
        client.POST('/v1/review/{draftVersionId}/decision', {
          params: { path: { draftVersionId }, header: { 'Idempotency-Key': key } },
          body,
        }),
      );
    },
    exportDraftVersion(draftId, version, body, idempotencyKey) {
      return unwrap<ExportResponseDto>(
        client.POST('/v1/drafts/{id}/versions/{version}/export', {
          params: { path: { id: draftId, version }, header: { 'Idempotency-Key': idempotencyKey } },
          body,
        }),
      );
    },
    downloadExport(exportId, variant) {
      const query = variant ? `?variant=${encodeURIComponent(variant)}` : '';
      return downloadBinary(`/v1/exports/${encodeURIComponent(exportId)}/file${query}`);
    },
    monitoringSummary(params) {
      return unwrap<MonitoringSummaryDto>(
        client.GET('/v1/monitoring/summary', { params: { query: { from: params?.from, to: params?.to } } }),
      );
    },
    monitoringTop(params) {
      return unwrap<MonitoringTopResponseDto>(
        client.GET('/v1/monitoring/top', {
          params: {
            query: {
              metric: params?.metric,
              kind: params?.kind,
              from: params?.from,
              to: params?.to,
              limit: params?.limit,
            },
          },
        }),
      );
    },
    monitoringRequests(params) {
      return unwrap<MonitoringRequestsResponseDto>(
        client.GET('/v1/monitoring/requests', {
          params: {
            query: {
              from: params?.from,
              to: params?.to,
              kind: params?.kind,
              status: params?.status,
              error_code: params?.error_code,
              sort: params?.sort,
              order: params?.order,
              cursor: params?.cursor,
              limit: params?.limit,
            },
          },
        }),
      );
    },
    monitoringRequestDetail(id) {
      return unwrap<MonitoringRequestDetailDto>(
        client.GET('/v1/monitoring/requests/{id}', { params: { path: { id } } }),
      );
    },
    monitoringToolCalls(params) {
      return unwrap<MonitoringToolCallsResponseDto>(
        client.GET('/v1/monitoring/tool-calls', {
          params: { query: { from: params?.from, to: params?.to, tool: params?.tool } },
        }),
      );
    },
    monitoringTimeseries(params) {
      return unwrap<MonitoringTimeseriesResponseDto>(
        client.GET('/v1/monitoring/timeseries', {
          params: {
            query: {
              metric: params.metric,
              from: params.from,
              to: params.to,
              step: params.step,
            },
          },
        }),
      );
    },
    monitoringBudget(scope) {
      return unwrap<MonitoringBudgetResponseDto>(
        client.GET('/v1/monitoring/budget', { params: { query: { scope } } }),
      );
    },
    monitoringAlerts() {
      return unwrap<MonitoringAlertsResponseDto>(client.GET('/v1/monitoring/alerts'));
    },
    monitoringReports() {
      return unwrap<MonitoringReportsResponseDto>(client.GET('/v1/monitoring/reports'));
    },
    monitoringAsk(body) {
      return unwrap<MonitoringAskResponseDto>(client.POST('/v1/monitoring/ask', { body }));
    },
    monitoringManualReport(body, idempotencyKey) {
      return unwrap<MonitoringManualReportResponseDto>(
        client.POST('/v1/monitoring/reports', {
          params: { header: { 'Idempotency-Key': idempotencyKey } },
          body,
        }),
      );
    },
    // Sprint 3.5: фиксированные медиа шаблонов (owner-only)
    uploadTemplateMedia(form, idempotencyKey) {
      return unwrap<TemplateMediaUploadResponseDto>(
        client.POST('/v1/template-media', {
          params: { header: { 'Idempotency-Key': idempotencyKey } },
          body: form as never,
        }),
      );
    },
    listTemplateMedia(params) {
      return unwrap<TemplateMediaListResponseDto>(
        client.GET('/v1/template-media', {
          params: {
            query: {
              kind: params?.kind,
              status: params?.status,
              cursor: params?.cursor,
              limit: params?.limit,
            },
          },
        }),
      );
    },
    getTemplateMedia(mediaId) {
      return unwrap<TemplateMediaDto>(
        client.GET('/v1/template-media/{id}', { params: { path: { id: mediaId } } }),
      );
    },
    patchTemplateMedia(mediaId, body) {
      return unwrap<TemplateMediaDto>(
        client.PATCH('/v1/template-media/{id}', { params: { path: { id: mediaId } }, body }),
      );
    },
    downloadTemplateMedia(mediaId) {
      return downloadBinary(`/v1/template-media/${encodeURIComponent(mediaId)}/file`);
    },
    downloadStoryboardAsset(jobId, assetId) {
      return downloadBinary(
        `/v1/jobs/${encodeURIComponent(jobId)}/storyboard/assets/${encodeURIComponent(assetId)}/file`,
      );
    },
  };
}

/** Удобно для web/mobile: сохранить/прочитать токен без ручных DTO. */
export type { Middleware } from 'openapi-fetch';
