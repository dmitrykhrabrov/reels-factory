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
  DEFAULT_DB_POOL_MAX,
  DEFAULT_FAKE_LLM_DELAY_MS,
  DEFAULT_FAKE_LLM_MODE,
  DEFAULT_FAKE_LLM_STAGE,
  DEFAULT_JOBS_QUEUE_NAME,
  DEFAULT_JWT_EXPIRES_IN_SECONDS,
  DEFAULT_LLM_BASE_URL,
  DEFAULT_LLM_MODEL,
  DEFAULT_OUTBOX_DISPATCH_INTERVAL_MS,
  DEFAULT_PG_BOSS_SCHEMA,
  DEFAULT_SERVER_HOST,
  DEFAULT_SERVER_PORT,
  DEFAULT_WORKER_CONCURRENCY,
  DEFAULT_WORKER_HEARTBEAT_MS,
  DEFAULT_WORKER_LEASE_MS,
  DEFAULT_WORKER_SWEEP_INTERVAL_MS,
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
