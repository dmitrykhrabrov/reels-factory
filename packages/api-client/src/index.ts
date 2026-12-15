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
export type JobEventsResponseDto = Schemas['JobEventsResponseDto'];
export type MetricsResponseDto = Schemas['MetricsResponseDto'];
export type HealthLiveDto = Schemas['HealthLiveDto'];
export type HealthReadyDto = Schemas['HealthReadyDto'];
export type ErrorEnvelopeDto = Schemas['ErrorEnvelopeDto'];
export type JobStatus = JobResponseDto['status'];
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

export interface MetricsParams {
  from?: string;
  to?: string;
}

export interface ApiClient {
  setToken(token: string | null): void;
  login(body: LoginDto): Promise<LoginResponseDto>;
  getMe(): Promise<UserDto>;
  getProfile(): Promise<ProfileResponseDto>;
  listTemplates(): Promise<TemplateListResponseDto>;
  getTemplate(id: string): Promise<TemplateDto>;
  createJob(body: CreateJobDto, idempotencyKey: string): Promise<JobAcceptedResponseDto>;
  listJobs(params?: ListJobsParams): Promise<JobListResponseDto>;
  getJob(id: string): Promise<JobResponseDto>;
  selectIdea(jobId: string, ideaId: string, idempotencyKey: string): Promise<JobAcceptedResponseDto>;
  getJobEvents(jobId: string): Promise<JobEventsResponseDto>;
  getMetrics(params?: MetricsParams): Promise<MetricsResponseDto>;
  healthLive(): Promise<HealthLiveDto>;
  healthReady(): Promise<HealthReadyDto>;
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
  };
}

/** Удобно для web/mobile: сохранить/прочитать токен без ручных DTO. */
export type { Middleware } from 'openapi-fetch';
