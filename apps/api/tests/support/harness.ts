import { randomUUID } from 'node:crypto';
import path from 'node:path';
import { NestFactory } from '@nestjs/core';
import type { INestApplicationContext } from '@nestjs/common';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { drizzle } from 'drizzle-orm/node-postgres';
import { Pool } from 'pg';
import type { JobSettings } from '@reels/contracts';
import { AppError } from '../../src/common/errors';
import { hashRequest } from '../../src/common/idempotency';
import { AppModule } from '../../src/app.module';
import { createApiApp } from '../../src/bootstrap';
import { AppConfigService } from '../../src/config';
import { DatabaseService } from '../../src/database/database.service';
import { runMigrations } from '../../src/database/migrate';
import * as schema from '../../src/database/schema';
import { JobsService } from '../../src/jobs/jobs.service';
import { ProfileService } from '../../src/profile/profile.service';
import { seedDatabase } from '../../src/seed/seed';
import { SEED_TONE_DEFAULTS } from '../../src/seed/seed-data';
import { StyleProfileService } from '../../src/style-profile/style-profile.service';
import { TemplatesService } from '../../src/templates/templates.service';
import { WorkerService } from '../../src/workers/worker.service';
import type { AuthenticatedUser } from '../../src/auth/auth.types';

export const hasDatabase = Boolean(process.env.TEST_DATABASE_URL);

export const TEST_OWNER = { email: 'owner@example.org', password: 'owner-test-password' };
export const TEST_AUTHOR = { email: 'author@example.org', password: 'author-test-password' };

const baseUrls = new WeakMap<object, string>();

const TRUNCATE = `TRUNCATE TABLE
  ai_response_cache,
  media_search_index, media_asset_texts, media_assets,
  user_style_profile_versions, user_style_profiles,
  monitoring_deliveries, monitoring_observer_runs, monitoring_alerts, monitoring_reports,
  exports, reviews, render_runs, draft_versions, drafts, music_tracks, template_media_audit, template_media, template_versions,
  assistant_pending_actions, assistant_tool_calls, assistant_messages, assistant_turns, assistant_threads,
  rag_chunks, rag_index_outbox,
  rag_document_events, rag_document_versions, rag_documents,
  job_script_variants, job_selections, job_artifacts, job_ideas, job_events, ai_exchanges, queue_outbox,
  jobs, worker_heartbeats, users, tone_settings, prompts, prompt_versions, templates, profiles
  RESTART IDENTITY CASCADE`;

export function testDatabaseUrl(): string {
  const url = process.env.TEST_DATABASE_URL;
  if (!url) throw new Error('TEST_DATABASE_URL не задан');
  return url;
}

/** Базовый URL поднятого тестового API (для observer/agent-токена и прямых fetch). */
export function testBaseUrl(app: object): string {
  const baseUrl = baseUrls.get(app);
  if (!baseUrl) throw new Error('Тестовый HTTP-сервер не запущен');
  return baseUrl;
}

/** Зарегистрировать кастомное testing-module приложение для harness http()/login(). */
export function setTestBaseUrl(app: object, baseUrl: string): void {
  baseUrls.set(app, baseUrl);
}

export async function resetDatabase(): Promise<void> {
  const url = testDatabaseUrl();
  await runMigrations(url, path.resolve(process.cwd(), 'drizzle'));
  const pool = new Pool({ connectionString: url, max: 1 });
  try {
    await pool.query(TRUNCATE);
    const db = drizzle(pool, { schema });
    await seedDatabase(db, {
      ownerEmail: TEST_OWNER.email,
      ownerPassword: TEST_OWNER.password,
      authorEmail: TEST_AUTHOR.email,
      authorPassword: TEST_AUTHOR.password,
    });
  } finally {
    await pool.end();
  }
}

function baseEnv(): NodeJS.ProcessEnv {
  return {
    NODE_ENV: 'test',
    APP_VERSION: 'test',
    APP_COMMIT_SHA: '0123456789abcdef0123456789abcdef01234567',
    HOST: '127.0.0.1',
    PORT: '3000',
    DATABASE_URL: testDatabaseUrl(),
    JWT_SECRET: 'test-secret-0123456789abcdef0123456789abcdef',
    JWT_EXPIRES_IN: '3600',
    LLM_PROVIDER: 'fake',
    FAKE_LLM_MODE: 'success',
    FAKE_LLM_STAGE: 'idea',
    FAKE_LLM_DELAY_MS: '50',
    AI_JOB_BUDGET_USD: '10',
    AI_DAILY_BUDGET_USD: '1000',
    AI_MAX_ATTEMPTS: '2',
    AI_RETRY_BASE_MS: '10',
    AI_STAGE_TIMEOUT_MS: '1000',
    AI_MAX_OUTPUT_TOKENS: '2000',
    AI_INPUT_PRICE_PER_1M_USD: '0.27',
    AI_OUTPUT_PRICE_PER_1M_USD: '1.1',
    OUTBOX_DISPATCH_INTERVAL_MS: '100',
    WORKER_LEASE_MS: '10000',
    WORKER_SWEEP_INTERVAL_MS: '500',
    WORKER_HEARTBEAT_MS: '500',
    WORKER_ID: 'reels-worker-test',
    // Sprint 2: fake-провайдеры в тестах; порог поиска снижен для детерминированных
    // fake-эмбеддингов (в production RAG_MIN_SCORE=0.20 по умолчанию).
    EMBEDDING_PROVIDER: 'fake',
    EMBEDDING_MODEL: 'intfloat/multilingual-e5-base',
    // Тот же pin, что в production/CI: quantized onnx/model_quantized.onnx.
    // Провайдер в тестах fake, поэтому файл модели не читается; env согласован.
    EMBEDDING_MODEL_FILE: 'onnx/model_quantized.onnx',
    EMBEDDING_MODEL_REVISION: '1ec9243030a27d1a115d5c340572074c125b58b2',
    EMBEDDING_MODEL_SHA256: 'df7a9a29309e3ad491e1783adf8baee710262cc06079c7cbab63c630277fac94',
    EMBEDDING_DIMENSIONS: '768',
    EMBEDDING_MAX_TOKENS: '512',
    EMBEDDING_QUERY_PREFIX: 'query: ',
    EMBEDDING_PASSAGE_PREFIX: 'passage: ',
    EMBEDDING_BATCH_SIZE: '8',
    EMBEDDING_MAX_RETRIES: '1',
    EMBEDDING_RETRY_BASE_MS: '10',
    FAKE_EMBEDDING_MODE: 'success',
    FAKE_EMBEDDING_DELAY_MS: '0',
    RAG_MIN_SCORE: '0.05',
    RAG_CHUNK_SIZE_CHARS: '300',
    RAG_CHUNK_OVERLAP_CHARS: '50',
    RAG_INDEX_MAX_ATTEMPTS: '2',
    RAG_TOP_K: '5',
    FAKE_TOOL_MODE: 'off',
    FAKE_ASSISTANT_MODE: 'success',
    FAKE_RAG_MODE: 'success',
    ASSISTANT_MAX_STEPS: '5',
    ASSISTANT_TOTAL_TIMEOUT_MS: '25000',
    ASSISTANT_LLM_TIMEOUT_MS: '5000',
    ASSISTANT_READ_TOOL_TIMEOUT_MS: '2000',
    ASSISTANT_TURN_BUDGET_USD: '10',
    RAG_CHAT_TURN_BUDGET_USD: '10',
    RAG_CHAT_TOTAL_TIMEOUT_MS: '20000',
    RAG_CHAT_LLM_TIMEOUT_MS: '5000',
    PENDING_ACTION_TTL_SEC: '600',
    PENDING_ACTION_SWEEP_INTERVAL_MS: '5000',
    // Sprint 3: очередь рендера/observer, приватные токены тестового контура.
    RENDER_QUEUE_NAME: 'reels-render-test',
    RENDER_TMP_DIR: path.resolve(process.cwd(), '.tmp', 'render-tests'),
    RENDER_TIMEOUT_MS: '30000',
    RENDER_MAX_ATTEMPTS: '2',
    RENDER_LEASE_MS: '10000',
    RENDER_HEARTBEAT_MS: '1000',
    RENDER_SWEEP_INTERVAL_MS: '500',
    METRICS_ENABLED: 'true',
    MONITORING_AGENT_TOKEN: 'test-monitoring-agent-token-0123456789abcdef',
    OBSERVER_SERVICE_TOKEN: 'test-observer-service-token-0123456789abcdef',
    OBSERVER_QUEUE_NAME: 'reels-observer-test',
    TEMPLATE_MAX_ACTIVE: '20',
    TEMPLATE_MAX_SCENES: '6',
    TEMPLATE_MAX_DURATION_SEC: '30',
    // Sprint 3.5: лимиты фиксированных медиа шаблонов (TZ §11).
    TEMPLATE_MEDIA_MAX_IMAGE_BYTES: String(10 * 1024 * 1024),
    TEMPLATE_MEDIA_MAX_VIDEO_BYTES: String(100 * 1024 * 1024),
    TEMPLATE_MEDIA_MAX_IMAGE_SIDE_PX: '4096',
    TEMPLATE_MEDIA_MAX_VIDEO_DURATION_SEC: '30',
    TEMPLATE_MEDIA_ALLOWED_IMAGE_MIME: 'image/jpeg,image/png,image/webp',
    TEMPLATE_MEDIA_ALLOWED_VIDEO_MIME: 'video/mp4,video/webm',
    // Media-RAG (ADR-025): лимиты/пороги для тестовых fake-эмбеддингов.
    MEDIA_IMPORT_ALLOWED_IMAGE_MIME: 'image/jpeg,image/png,image/webp',
    MEDIA_IMPORT_ALLOWED_VIDEO_MIME: 'video/mp4,video/webm,video/quicktime',
    MEDIA_IMPORT_ALLOWED_AUDIO_MIME: 'audio/mpeg,audio/mp4,audio/aac,audio/ogg,audio/wav,audio/x-wav',
    MEDIA_VECTOR_MIN_SCORE: '0.05',
    MEDIA_LEXICAL_MIN_RANK: '0.0001',
    MEDIA_MUSIC_MIN_SCORE: '0.05',
    MEDIA_CANDIDATE_LIMIT: '20',
    RRF_K: '60',
    MEDIA_SEARCH_TIMEOUT_MS: '3000',
    STORYBOARD_MAX_TOOL_CALLS: '16',
    STORYBOARD_MAX_ROUNDS: '8',
    STORYBOARD_TIMEOUT_MS: '120000',
    // Day 34: дефолты в тестах (кэш в fake выключен по умолчанию; лимит 20 не
    // мешает существующим тестам; семафор 2 как дефолт; таймаут очереди 120 с).
    AI_CACHE_ENABLED: 'false',
    RATE_LIMIT_AI_PER_MIN: '20',
    AI_CONCURRENCY: '2',
    AI_QUEUE_WAIT_TIMEOUT_MS: '120000',
  };
}

/** Применить базовое тестовое окружение (для кастомных testing-module приложений). */
export function applyTestEnv(overrides: NodeJS.ProcessEnv = {}): void {
  Object.assign(process.env, baseEnv(), overrides);
}

export interface TestRuntime {
  app: NestFastifyApplication;
  workerApp: INestApplicationContext;
  close(): Promise<void>;
  queueName: string;
}

/** Поднимает API и worker в одном процессе (как разные entrypoint на общей БД). */
export async function createRuntime(overrides: NodeJS.ProcessEnv = {}): Promise<TestRuntime> {
  const queueName = overrides.JOBS_QUEUE_NAME ?? `reels-test-${randomUUID().slice(0, 8)}`;
  const ragQueueName = overrides.RAG_QUEUE_NAME ?? `reels-rag-test-${randomUUID().slice(0, 8)}`;
  const renderQueueName = overrides.RENDER_QUEUE_NAME ?? `reels-render-test-${randomUUID().slice(0, 8)}`;
  Object.assign(process.env, baseEnv(), overrides, {
    JOBS_QUEUE_NAME: queueName,
    RAG_QUEUE_NAME: ragQueueName,
    RENDER_QUEUE_NAME: renderQueueName,
  });

  const app = await createApiApp();
  await app.init();
  // Поднимаем реальный HTTP-сервер на эфемерном порту: тесты идут через
  // настоящий Fastify-стек. app.inject тянет light-my-request → ESM-only cookie,
  // что на Node 20.16 падает с ERR_REQUIRE_ESM (CI Node 20 latest это умеет).
  await app.listen(0, '127.0.0.1');
  const address = app.getHttpServer().address();
  if (!address || typeof address === 'string') {
    throw new Error('Не удалось определить адрес тестового HTTP-сервера');
  }
  baseUrls.set(app, `http://127.0.0.1:${address.port}`);
  const workerApp = await NestFactory.createApplicationContext(AppModule, {
    logger: false,
    // Не переключать глобальный NestFactory.abortOnError обратно в true:
    // иначе синхронные ошибки adapter-вызовов снова завершают процесс вместо throw.
    abortOnError: false,
  });
  const worker = workerApp.get(WorkerService);
  await worker.start();

  return {
    app,
    workerApp,
    queueName,
    async close() {
      worker.stop();
      await workerApp.close();
      await app.close();
    },
  };
}

export interface HttpResult {
  status: number;
  body: any;
  headers: Record<string, unknown>;
}

export async function http(
  app: NestFastifyApplication,
  options: {
    method: 'GET' | 'POST' | 'PATCH' | 'DELETE' | 'PUT';
    url: string;
    token?: string;
    headers?: Record<string, string>;
    payload?: unknown;
  },
): Promise<HttpResult> {
  const baseUrl = baseUrls.get(app);
  if (!baseUrl) throw new Error('Тестовый HTTP-сервер не запущен');
  const response = await fetch(`${baseUrl}${options.url}`, {
    method: options.method,
    headers: {
      ...(options.payload !== undefined ? { 'content-type': 'application/json' } : {}),
      ...(options.token ? { authorization: `Bearer ${options.token}` } : {}),
      ...(options.headers ?? {}),
    },
    ...(options.payload !== undefined ? { body: JSON.stringify(options.payload) } : {}),
  });
  const text = await response.text();
  return {
    status: response.status,
    body: text ? JSON.parse(text) : null,
    headers: Object.fromEntries(response.headers.entries()),
  };
}

/** Бинарный GET (например, скачивание RAG-файла) без JSON-разбора. */
export async function httpRaw(
  app: NestFastifyApplication,
  options: { url: string; token: string },
): Promise<{ status: number; body: Buffer; headers: Record<string, string> }> {
  const baseUrl = baseUrls.get(app);
  if (!baseUrl) throw new Error('Тестовый HTTP-сервер не запущен');
  const response = await fetch(`${baseUrl}${options.url}`, {
    method: 'GET',
    headers: { authorization: `Bearer ${options.token}` },
  });
  return {
    status: response.status,
    body: Buffer.from(await response.arrayBuffer()),
    headers: Object.fromEntries(response.headers.entries()),
  };
}

/** S2: multipart-запрос (RAG upload/version). FormData ставит boundary сам. */
export async function httpMultipart(
  app: NestFastifyApplication,
  options: { url: string; token: string; form: FormData; idempotencyKey: string },
): Promise<HttpResult> {
  const baseUrl = baseUrls.get(app);
  if (!baseUrl) throw new Error('Тестовый HTTP-сервер не запущен');
  const response = await fetch(`${baseUrl}${options.url}`, {
    method: 'POST',
    headers: {
      authorization: `Bearer ${options.token}`,
      'idempotency-key': options.idempotencyKey,
    },
    body: options.form,
  });
  const text = await response.text();
  let body: unknown = null;
  try {
    body = text ? JSON.parse(text) : null;
  } catch {
    body = text;
  }
  return { status: response.status, body, headers: Object.fromEntries(response.headers.entries()) };
}

export async function login(
  app: NestFastifyApplication,
  credentials: { email: string; password: string },
): Promise<string> {
  const result = await http(app, {
    method: 'POST',
    url: '/v1/auth/login',
    payload: { email: credentials.email, password: credentials.password },
  });
  if (result.status !== 200) {
    throw new Error(`login failed: ${result.status} ${JSON.stringify(result.body)}`);
  }
  return result.body.access_token as string;
}

export function jobPayload(templateId: string, overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    template_id: templateId,
    topic: 'Сделай ролик о том, почему люди боятся просить о помощи',
    audience: 'взрослые люди, которым трудно обращаться за поддержкой',
    link: 'https://example.org/help',
    own_text: 'Просить о помощи — не слабость. Начни с фразы: «Мне нужна поддержка».',
    settings: {
      temperature: 0.7,
      humor: 2,
      harshness: 2,
      formality: 2,
    },
    ...overrides,
  };
}

export async function waitForJob(
  app: NestFastifyApplication,
  token: string,
  jobId: string,
  statuses: string[],
  timeoutMs = 20_000,
): Promise<any> {
  const deadline = Date.now() + timeoutMs;
  let last: any;
  while (Date.now() < deadline) {
    const result = await http(app, { method: 'GET', url: `/v1/jobs/${jobId}`, token });
    last = result.body;
    if (statuses.includes(last?.status)) return last;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error(`job ${jobId} не достиг статуса ${statuses.join('/')} за ${timeoutMs}ms; последний: ${last?.status}`);
}

/**
 * fix-21: новый job создаётся только по шаблону со storyboard_mode=llm_tools.
 * Для общих тестов берём первый активный llm_tools-шаблон; старые шаблоны
 * используются только через createLegacyJob (уже созданный старый job).
 */
export async function firstTemplateId(app: NestFastifyApplication, token: string): Promise<string> {
  const result = await http(app, { method: 'GET', url: '/v1/templates', token });
  const items = (result.body.items ?? []) as Array<{ id: string; storyboard_mode?: string }>;
  const llmTools = items.find((item) => item.storyboard_mode === 'llm_tools');
  const chosen = llmTools ?? items[0];
  if (!chosen) throw new Error('В каталоге нет активных шаблонов');
  return chosen.id;
}

/** F-08: активный slot-ready-вариант сценария из ответа GET /v1/jobs/{id}. */
export function activeScriptVariant(job: any): any {
  const variants = Array.isArray(job?.script_variants) ? job.script_variants : [];
  return variants.find((variant: any) => variant.status === 'active');
}

/** F-08: POST /v1/jobs/{id}/select-script с обязательным Idempotency-Key. */
export async function selectScriptVariant(
  app: NestFastifyApplication,
  token: string,
  jobId: string,
  variantId: string,
  idempotencyKey = `select-script-${randomUUID()}`,
): Promise<HttpResult> {
  return http(app, {
    method: 'POST',
    url: `/v1/jobs/${jobId}/select-script`,
    token,
    headers: { 'idempotency-key': idempotencyKey },
    payload: { variant_id: variantId },
  });
}

/**
 * F-08: человек-шаг после выбора идеи. Ждёт awaiting_script, выбирает
 * slot-ready-вариант (backend mapping без LLM-storyboard) и возвращает финальный
 * job (succeeded/failed). При падении генерации сценария возвращает failed.
 */
export async function completeScriptFlow(
  app: NestFastifyApplication,
  token: string,
  jobId: string,
  variantIndex = 0,
): Promise<any> {
  const awaiting = await waitForJob(app, token, jobId, ['awaiting_script', 'failed']);
  if (awaiting.status === 'failed') return awaiting;
  const active = (awaiting.script_variants ?? []).filter((variant: any) => variant.status === 'active');
  const variant = active[variantIndex] ?? active[0];
  if (!variant) {
    throw new Error(`job ${jobId}: в awaiting_script нет активного варианта сценария`);
  }
  const selected = await selectScriptVariant(app, token, jobId, variant.id);
  if (selected.status !== 202) {
    throw new Error(`select-script failed: ${selected.status} ${JSON.stringify(selected.body)}`);
  }
  return waitForJob(app, token, jobId, ['succeeded', 'failed']);
}

export async function createJob(
  app: NestFastifyApplication,
  token: string,
  templateId: string,
  idempotencyKey: string,
  overrides: Record<string, unknown> = {},
): Promise<HttpResult> {
  return http(app, {
    method: 'POST',
    url: '/v1/jobs',
    token,
    headers: { 'idempotency-key': idempotencyKey },
    payload: jobPayload(templateId, overrides),
  });
}

function userFromToken(token: string): AuthenticatedUser {
  const encoded = token.split('.')[1] ?? '';
  const payload = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8')) as {
    sub: string;
    role: string;
    profile_id: string;
  };
  return {
    id: payload.sub,
    role: payload.role as AuthenticatedUser['role'],
    profileId: payload.profile_id,
    email: '',
  };
}

/**
 * fix-21: тестовая подготовка уже существующего старого job. Создание нового
 * job по старому шаблону через API запрещено (POST /v1/jobs → 422), поэтому
 * регрессионные тесты старого пути вставляют строку job тем же application
 * service insertJobInTransaction, но в обход проверки нового job. Для проверки
 * самого запрета используется createJob/HTTP.
 */
export async function createLegacyJob(
  app: NestFastifyApplication,
  token: string,
  templateId: string,
  idempotencyKey: string,
  overrides: Record<string, unknown> = {},
): Promise<HttpResult> {
  const user = userFromToken(token);
  const templates = app.get(TemplatesService);
  const profile = app.get(ProfileService);
  const styleProfile = app.get(StyleProfileService);
  const database = app.get(DatabaseService);
  const config = app.get(AppConfigService);
  const jobs = app.get(JobsService);

  const template = await templates.getActiveRowForNewJob(user.profileId, templateId);
  const templateSpec = await templates.getSpecForVersion(user.profileId, template.id, template.version);
  const settingsInput = (overrides.settings ?? SEED_TONE_DEFAULTS) as Partial<JobSettings>;
  const settings = await profile.resolveSettings(user.profileId, settingsInput);
  const styleResolution = await styleProfile.resolveSnapshotForNewJob(user, settings);
  const styleSnapshot = styleResolution.snapshot;
  const activePrompts = await profile.getActivePromptRows(user.profileId);
  const promptVersions = activePrompts.map((prompt) => ({
    kind: prompt.kind,
    prompt_id: prompt.prompt_id,
    version: prompt.version,
  }));
  const c = config.get();
  const input = {
    topic:
      typeof overrides.topic === 'string'
        ? overrides.topic
        : 'Сделай ролик о том, почему люди боятся просить о помощи',
    audience:
      typeof overrides.audience === 'string'
        ? overrides.audience
        : 'взрослые люди, которым трудно обращаться за поддержкой',
    link: typeof overrides.link === 'string' ? overrides.link : 'https://example.org/help',
    own_text:
      typeof overrides.own_text === 'string'
        ? overrides.own_text
        : 'Просить о помощи — не слабость. Начни с фразы: «Мне нужна поддержка».',
  };
  const traceId = randomUUID();
  const requestHash = hashRequest({
    template_id: templateId,
    topic: input.topic,
    audience: input.audience,
    link: input.link,
    own_text: input.own_text,
    settings: settingsInput,
  });
  try {
    const job = await database.db.transaction(async (tx) =>
      jobs.insertJobInTransaction(
        tx,
        user,
        { template_id: templateId, topic: input.topic } as never,
        {
          template,
          templateSpec,
          settings,
          styleSnapshot,
          styleFallbackReason: styleResolution.reason,
          styleFallbackVersionId: styleResolution.versionId,
          promptVersions,
          input,
          model: c.LLM_PROVIDER === 'fake' ? 'fake-llm' : c.LLM_MODEL,
          requestHash,
        },
        idempotencyKey,
        traceId,
      ),
    );
    return {
      status: 202,
      body: { job_id: job.job.id, status: job.job.status, trace_id: job.job.traceId },
      headers: {},
    };
  } catch (error) {
    if (error instanceof AppError) {
      return {
        status: error.status,
        body: { error: { code: error.code, message: error.message, trace_id: traceId, details: error.details } },
        headers: {},
      };
    }
    throw error;
  }
}
