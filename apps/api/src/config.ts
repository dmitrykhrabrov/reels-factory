import { hostname } from 'node:os';
import { randomUUID } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import {
  DEFAULT_AI_DAILY_BUDGET_USD,
  DEFAULT_AI_INPUT_PRICE_PER_1M_USD,
  DEFAULT_AI_JOB_BUDGET_USD,
  DEFAULT_AI_MAX_ATTEMPTS,
  DEFAULT_AI_MAX_OUTPUT_TOKENS,
  DEFAULT_AI_OUTPUT_PRICE_PER_1M_USD,
  DEFAULT_AI_RETRY_BASE_MS,
  DEFAULT_AI_STAGE_TIMEOUT_MS,
  DEFAULT_ASSISTANT_LLM_TIMEOUT_MS,
  DEFAULT_ASSISTANT_MAX_HISTORY_MESSAGES,
  DEFAULT_ASSISTANT_MAX_HISTORY_TOKENS,
  DEFAULT_ASSISTANT_MAX_STEPS,
  DEFAULT_ASSISTANT_READ_TOOL_TIMEOUT_MS,
  DEFAULT_ASSISTANT_TOTAL_TIMEOUT_MS,
  DEFAULT_ASSISTANT_TURN_BUDGET_USD,
  DEFAULT_DB_POOL_MAX,
  DEFAULT_EMBEDDING_PROVIDER,
  DEFAULT_FAKE_ASSISTANT_MODE,
  DEFAULT_FAKE_EMBEDDING_DELAY_MS,
  DEFAULT_FAKE_EMBEDDING_MODE,
  DEFAULT_FAKE_LLM_DELAY_MS,
  DEFAULT_FAKE_LLM_MODE,
  DEFAULT_FAKE_LLM_STAGE,
  DEFAULT_FAKE_RAG_MODE,
  DEFAULT_FAKE_TOOL_MODE,
  DEFAULT_JOBS_QUEUE_NAME,
  DEFAULT_JWT_EXPIRES_IN_SECONDS,
  DEFAULT_LLM_BASE_URL,
  DEFAULT_LLM_MODEL,
  DEFAULT_OPENAI_BASE_URL,
  DEFAULT_OPENAI_EMBEDDING_BATCH_SIZE,
  DEFAULT_OPENAI_EMBEDDING_DIMENSIONS,
  DEFAULT_OPENAI_EMBEDDING_MAX_RETRIES,
  DEFAULT_OPENAI_EMBEDDING_MODEL,
  DEFAULT_OPENAI_EMBEDDING_PRICE_PER_1M_TOKENS_USD,
  DEFAULT_OPENAI_EMBEDDING_RETRY_BASE_MS,
  DEFAULT_OPENAI_EMBEDDING_TIMEOUT_MS,
  DEFAULT_OUTBOX_DISPATCH_INTERVAL_MS,
  DEFAULT_PENDING_ACTION_SWEEP_INTERVAL_MS,
  DEFAULT_PENDING_ACTION_TTL_SEC,
  DEFAULT_PG_BOSS_SCHEMA,
  DEFAULT_RAG_CHAT_LLM_TIMEOUT_MS,
  DEFAULT_RAG_CHAT_TOTAL_TIMEOUT_MS,
  DEFAULT_RAG_CHAT_TURN_BUDGET_USD,
  DEFAULT_RAG_CHUNK_OVERLAP_CHARS,
  DEFAULT_RAG_CHUNK_SIZE_CHARS,
  DEFAULT_RAG_INDEX_MAX_ATTEMPTS,
  DEFAULT_RAG_INDEX_TIMEOUT_MS,
  DEFAULT_RAG_MAX_FILE_BYTES,
  DEFAULT_RAG_MAX_PAGES,
  DEFAULT_RAG_MIN_SCORE,
  DEFAULT_RAG_QUEUE_NAME,
  DEFAULT_RAG_TOP_K,
  DEFAULT_S3_BUCKET,
  DEFAULT_S3_FORCE_PATH_STYLE,
  DEFAULT_S3_PREFIX,
  DEFAULT_S3_REGION,
  DEFAULT_SERVER_HOST,
  DEFAULT_SERVER_PORT,
  DEFAULT_WORKER_CONCURRENCY,
  DEFAULT_WORKER_HEARTBEAT_MS,
  DEFAULT_WORKER_LEASE_MS,
  DEFAULT_WORKER_SWEEP_INTERVAL_MS,
  FIXED_EMBEDDING_DIMENSIONS,
  HARD_ASSISTANT_MAX_STEPS,
} from '@reels/config';
import { z } from 'zod';

const optionalString = z
  .string()
  .optional()
  .transform((v) => (v === undefined || v.trim() === '' ? undefined : v));

const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  APP_VERSION: z.string().default('0.1.0'),
  APP_COMMIT_SHA: z.string().default('unknown'),
  HOST: z.string().default(DEFAULT_SERVER_HOST),
  PORT: z.coerce.number().int().min(1).max(65535).default(DEFAULT_SERVER_PORT),
  CORS_ORIGINS: z.string().default(''),
  DATABASE_URL: z.string().min(1, 'DATABASE_URL обязателен'),
  DB_POOL_MAX: z.coerce.number().int().min(1).max(100).default(DEFAULT_DB_POOL_MAX),

  JWT_SECRET: z.string().min(32, 'JWT_SECRET должен быть не короче 32 символов'),
  JWT_EXPIRES_IN: z.coerce.number().int().min(60).max(60 * 60 * 24 * 30).default(DEFAULT_JWT_EXPIRES_IN_SECONDS),

  SEED_OWNER_EMAIL: optionalString,
  SEED_OWNER_PASSWORD: optionalString,
  SEED_AUTHOR_EMAIL: optionalString,
  SEED_AUTHOR_PASSWORD: optionalString,

  LLM_PROVIDER: z.enum(['fake', 'deepseek']).default('fake'),
  LLM_API_KEY: optionalString,
  LLM_BASE_URL: z.string().url().default(DEFAULT_LLM_BASE_URL),
  LLM_MODEL: z.string().min(1).default(DEFAULT_LLM_MODEL),
  AI_INPUT_PRICE_PER_1M_USD: z.coerce.number().min(0).default(DEFAULT_AI_INPUT_PRICE_PER_1M_USD),
  AI_OUTPUT_PRICE_PER_1M_USD: z.coerce.number().min(0).default(DEFAULT_AI_OUTPUT_PRICE_PER_1M_USD),
  AI_JOB_BUDGET_USD: z.coerce.number().min(0).default(DEFAULT_AI_JOB_BUDGET_USD),
  AI_DAILY_BUDGET_USD: z.coerce.number().min(0).default(DEFAULT_AI_DAILY_BUDGET_USD),
  AI_MAX_ATTEMPTS: z.coerce.number().int().min(1).max(10).default(DEFAULT_AI_MAX_ATTEMPTS),
  AI_RETRY_BASE_MS: z.coerce.number().int().min(0).max(60_000).default(DEFAULT_AI_RETRY_BASE_MS),
  AI_STAGE_TIMEOUT_MS: z.coerce.number().int().min(10).max(600_000).default(DEFAULT_AI_STAGE_TIMEOUT_MS),
  AI_MAX_OUTPUT_TOKENS: z.coerce.number().int().min(64).max(32_768).default(DEFAULT_AI_MAX_OUTPUT_TOKENS),

  FAKE_LLM_MODE: z
    .enum([
      'success',
      'transient_provider_error',
      'provider_error',
      'invalid_json',
      'invariant_violation',
      'timeout',
      'slow',
    ])
    .default(DEFAULT_FAKE_LLM_MODE),
  FAKE_LLM_STAGE: z.enum(['idea', 'script', 'storyboard']).default(DEFAULT_FAKE_LLM_STAGE),
  FAKE_LLM_DELAY_MS: z.coerce.number().int().min(0).max(600_000).default(DEFAULT_FAKE_LLM_DELAY_MS),

  JOBS_QUEUE_NAME: z.string().min(1).max(100).default(DEFAULT_JOBS_QUEUE_NAME),
  PG_BOSS_SCHEMA: z.string().min(1).max(60).default(DEFAULT_PG_BOSS_SCHEMA),
  OUTBOX_DISPATCH_INTERVAL_MS: z.coerce.number().int().min(50).max(60_000).default(DEFAULT_OUTBOX_DISPATCH_INTERVAL_MS),
  WORKER_LEASE_MS: z.coerce.number().int().min(1000).max(3_600_000).default(DEFAULT_WORKER_LEASE_MS),
  WORKER_SWEEP_INTERVAL_MS: z.coerce.number().int().min(100).max(600_000).default(DEFAULT_WORKER_SWEEP_INTERVAL_MS),
  WORKER_HEARTBEAT_MS: z.coerce.number().int().min(100).max(600_000).default(DEFAULT_WORKER_HEARTBEAT_MS),
  WORKER_ID: optionalString,
  WORKER_CONCURRENCY: z.coerce.number().int().min(1).max(16).default(DEFAULT_WORKER_CONCURRENCY),

  // ------------------------------------------------------------ Sprint 2
  EMBEDDING_PROVIDER: z.enum(['openai', 'fake']).default(DEFAULT_EMBEDDING_PROVIDER),
  OPENAI_API_KEY: optionalString,
  OPENAI_BASE_URL: z.string().url().default(DEFAULT_OPENAI_BASE_URL),
  OPENAI_EMBEDDING_MODEL: z.string().min(1).default(DEFAULT_OPENAI_EMBEDDING_MODEL),
  OPENAI_EMBEDDING_DIMENSIONS: z.coerce
    .number()
    .int()
    .default(DEFAULT_OPENAI_EMBEDDING_DIMENSIONS)
    .refine((v) => v === FIXED_EMBEDDING_DIMENSIONS, {
      message: `OPENAI_EMBEDDING_DIMENSIONS должен быть ${FIXED_EMBEDDING_DIMENSIONS} (HNSW ≤2000; 3072 без halfvec нельзя)`,
    }),
  OPENAI_EMBEDDING_TIMEOUT_MS: z.coerce
    .number()
    .int()
    .min(5000)
    .max(120_000)
    .default(DEFAULT_OPENAI_EMBEDDING_TIMEOUT_MS),
  OPENAI_EMBEDDING_BATCH_SIZE: z.coerce
    .number()
    .int()
    .min(1)
    .max(256)
    .default(DEFAULT_OPENAI_EMBEDDING_BATCH_SIZE),
  OPENAI_EMBEDDING_MAX_RETRIES: z.coerce
    .number()
    .int()
    .min(0)
    .max(5)
    .default(DEFAULT_OPENAI_EMBEDDING_MAX_RETRIES),
  OPENAI_EMBEDDING_RETRY_BASE_MS: z.coerce
    .number()
    .int()
    .min(0)
    .max(60_000)
    .default(DEFAULT_OPENAI_EMBEDDING_RETRY_BASE_MS),
  OPENAI_EMBEDDING_PRICE_PER_1M_TOKENS_USD: z.coerce
    .number()
    .min(0)
    .default(DEFAULT_OPENAI_EMBEDDING_PRICE_PER_1M_TOKENS_USD),
  FAKE_EMBEDDING_MODE: z
    .enum(['success', 'error', 'slow', 'invalid_dimensions'])
    .default(DEFAULT_FAKE_EMBEDDING_MODE),
  FAKE_RAG_MODE: z.enum(['success', 'invalid_citation', 'no_answer', 'tool_error']).default(DEFAULT_FAKE_RAG_MODE),
  FAKE_EMBEDDING_DELAY_MS: z.coerce.number().int().min(0).max(600_000).default(DEFAULT_FAKE_EMBEDDING_DELAY_MS),
  FAKE_TOOL_MODE: z.enum(['off', 'error', 'timeout']).default(DEFAULT_FAKE_TOOL_MODE),
  FAKE_TOOL_NAME: optionalString,
  FAKE_ASSISTANT_MODE: z
    .enum(['success', 'two_read_tools', 'read_then_write', 'clarify', 'tool_error', 'loop_limit', 'timeout'])
    .default(DEFAULT_FAKE_ASSISTANT_MODE),
  ASSISTANT_MAX_STEPS: z.coerce
    .number()
    .int()
    .min(1)
    .max(HARD_ASSISTANT_MAX_STEPS)
    .default(DEFAULT_ASSISTANT_MAX_STEPS),
  ASSISTANT_MAX_HISTORY_MESSAGES: z.coerce
    .number()
    .int()
    .min(1)
    .max(50)
    .default(DEFAULT_ASSISTANT_MAX_HISTORY_MESSAGES),
  ASSISTANT_MAX_HISTORY_TOKENS: z.coerce
    .number()
    .int()
    .min(1)
    .max(32_000)
    .default(DEFAULT_ASSISTANT_MAX_HISTORY_TOKENS),
  ASSISTANT_TOTAL_TIMEOUT_MS: z.coerce
    .number()
    .int()
    .min(5000)
    .max(60_000)
    .default(DEFAULT_ASSISTANT_TOTAL_TIMEOUT_MS),
  ASSISTANT_LLM_TIMEOUT_MS: z.coerce
    .number()
    .int()
    .min(1000)
    .max(30_000)
    .default(DEFAULT_ASSISTANT_LLM_TIMEOUT_MS),
  ASSISTANT_READ_TOOL_TIMEOUT_MS: z.coerce
    .number()
    .int()
    .min(1000)
    .max(15_000)
    .default(DEFAULT_ASSISTANT_READ_TOOL_TIMEOUT_MS),
  ASSISTANT_TURN_BUDGET_USD: z.coerce.number().min(0).default(DEFAULT_ASSISTANT_TURN_BUDGET_USD),
  RAG_CHAT_TURN_BUDGET_USD: z.coerce.number().min(0).default(DEFAULT_RAG_CHAT_TURN_BUDGET_USD),
  RAG_CHAT_TOTAL_TIMEOUT_MS: z.coerce
    .number()
    .int()
    .min(5000)
    .max(60_000)
    .default(DEFAULT_RAG_CHAT_TOTAL_TIMEOUT_MS),
  RAG_CHAT_LLM_TIMEOUT_MS: z.coerce
    .number()
    .int()
    .min(1000)
    .max(30_000)
    .default(DEFAULT_RAG_CHAT_LLM_TIMEOUT_MS),
  PENDING_ACTION_TTL_SEC: z.coerce
    .number()
    .int()
    .min(60)
    .max(3600)
    .default(DEFAULT_PENDING_ACTION_TTL_SEC),
  PENDING_ACTION_SWEEP_INTERVAL_MS: z.coerce
    .number()
    .int()
    .min(5000)
    .max(300_000)
    .default(DEFAULT_PENDING_ACTION_SWEEP_INTERVAL_MS),
  RAG_TOP_K: z.coerce.number().int().min(1).max(10).default(DEFAULT_RAG_TOP_K),
  RAG_MIN_SCORE: z.coerce.number().min(0).max(1).default(DEFAULT_RAG_MIN_SCORE),
  RAG_CHUNK_SIZE_CHARS: z.coerce.number().int().min(300).max(4000).default(DEFAULT_RAG_CHUNK_SIZE_CHARS),
  RAG_CHUNK_OVERLAP_CHARS: z.coerce
    .number()
    .int()
    .min(0)
    .max(3999)
    .default(DEFAULT_RAG_CHUNK_OVERLAP_CHARS),
  RAG_MAX_FILE_BYTES: z.coerce
    .number()
    .int()
    .min(1024)
    .max(100 * 1024 * 1024)
    .default(DEFAULT_RAG_MAX_FILE_BYTES),
  RAG_MAX_PAGES: z.coerce.number().int().min(1).max(2000).default(DEFAULT_RAG_MAX_PAGES),
  RAG_INDEX_MAX_ATTEMPTS: z.coerce.number().int().min(1).max(5).default(DEFAULT_RAG_INDEX_MAX_ATTEMPTS),
  RAG_INDEX_TIMEOUT_MS: z.coerce
    .number()
    .int()
    .min(10_000)
    .max(3_600_000)
    .default(DEFAULT_RAG_INDEX_TIMEOUT_MS),
  RAG_QUEUE_NAME: z.string().min(1).max(100).default(DEFAULT_RAG_QUEUE_NAME),
  S3_ENDPOINT: optionalString,
  S3_REGION: z.string().min(1).default(DEFAULT_S3_REGION),
  S3_BUCKET: z.string().min(1).max(100).default(DEFAULT_S3_BUCKET),
  S3_ACCESS_KEY_ID: optionalString,
  S3_SECRET_ACCESS_KEY: optionalString,
  S3_FORCE_PATH_STYLE: z
    .enum(['true', 'false'])
    .default(DEFAULT_S3_FORCE_PATH_STYLE ? 'true' : 'false')
    .transform((v) => v === 'true'),
  S3_PREFIX: z.string().max(200).default(DEFAULT_S3_PREFIX),

  OPENAPI_GENERATION: z.string().optional(),
});

export type Env = z.infer<typeof envSchema>;

export interface AppConfig extends Env {
  workerId: string;
  corsOrigins: string[];
  openApiGeneration: boolean;
  /** Проблемы конфигурации, при которых readiness обязан вернуть 503. */
  configIssues: string[];
  isProduction: boolean;
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): AppConfig {
  const parsed = envSchema.safeParse(env);
  if (!parsed.success) {
    const details = parsed.error.issues.map((i) => `${i.path.join('.') || 'env'}: ${i.message}`).join('; ');
    throw new Error(`Некорректная конфигурация окружения: ${details}`);
  }
  const e = parsed.data;
  const isProduction = e.NODE_ENV === 'production';
  const configIssues: string[] = [];

  if (isProduction && e.LLM_PROVIDER === 'fake') {
    configIssues.push('LLM_PROVIDER=fake запрещён в production');
  }
  if (e.LLM_PROVIDER === 'deepseek' && !e.LLM_API_KEY) {
    configIssues.push('LLM_PROVIDER=deepseek требует LLM_API_KEY');
  }

  // ---------------------------------------------------------- Sprint 2
  if (isProduction && e.EMBEDDING_PROVIDER === 'fake') {
    configIssues.push('EMBEDDING_PROVIDER=fake запрещён в production');
  }
  if (e.EMBEDDING_PROVIDER === 'openai' && !e.OPENAI_API_KEY) {
    configIssues.push('EMBEDDING_PROVIDER=openai требует OPENAI_API_KEY');
  }
  if (isProduction) {
    if (e.FAKE_EMBEDDING_MODE !== 'success') configIssues.push('FAKE_EMBEDDING_MODE запрещён в production');
    if (e.FAKE_EMBEDDING_DELAY_MS !== 0) configIssues.push('FAKE_EMBEDDING_DELAY_MS запрещён в production');
    if (e.FAKE_RAG_MODE !== 'success') configIssues.push('FAKE_RAG_MODE запрещён в production');
    if (e.FAKE_TOOL_MODE !== 'off') configIssues.push('FAKE_TOOL_MODE запрещён в production');
    if (e.FAKE_ASSISTANT_MODE !== 'success') configIssues.push('FAKE_ASSISTANT_MODE запрещён в production');
    if (!e.S3_ENDPOINT) configIssues.push('S3_ENDPOINT обязателен в production (RAG-хранилище)');
    if (!e.S3_ACCESS_KEY_ID || !e.S3_SECRET_ACCESS_KEY) {
      configIssues.push('S3_ACCESS_KEY_ID/S3_SECRET_ACCESS_KEY обязательны в production');
    }
  }
  if (e.RAG_CHUNK_OVERLAP_CHARS >= e.RAG_CHUNK_SIZE_CHARS) {
    configIssues.push('RAG_CHUNK_OVERLAP_CHARS должен быть меньше RAG_CHUNK_SIZE_CHARS');
  }

  return {
    ...e,
    workerId: e.WORKER_ID ?? `${hostname()}-${process.pid}-${randomUUID().slice(0, 8)}`,
    corsOrigins: e.CORS_ORIGINS.split(',')
      .map((s) => s.trim())
      .filter(Boolean),
    openApiGeneration: e.OPENAPI_GENERATION === '1',
    configIssues,
    isProduction,
  };
}

@Injectable()
export class AppConfigService {
  readonly config: AppConfig;

  constructor() {
    this.config = loadConfig(process.env);
  }

  get(): AppConfig {
    return this.config;
  }

  /** Для фатальных проверок worker: fake в production и отсутствие ключа реального провайдера. */
  fatalIssues(): string[] {
    return this.config.configIssues.filter((issue) => !issue.startsWith('APP_COMMIT_SHA'));
  }
}
