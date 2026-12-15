/**
 * Общие несекретные константы и значения по умолчанию Reels Factory.
 *
 * Пакет используется API, web и mobile. Ключи, пароли, JWT-секреты и прочие
 * секреты сюда не добавляются: они задаются только через env/секреты окружения.
 */

export const APP_NAME = 'Reels Factory';

/** Версия контракта и публичный base path (Caddy проксирует /api). */
export const API_CONTRACT_VERSION = 'v1';
export const PUBLIC_API_PREFIX = '/api';
export const API_CONTRACT_BASE_PATH = `${PUBLIC_API_PREFIX}/${API_CONTRACT_VERSION}`;

/** Внутренние пути API (без публичного префикса /api). */
export const HEALTH_LIVE_PATH = '/health/live';
export const HEALTH_READY_PATH = '/health/ready';
export const PUBLIC_HEALTH_LIVE_PATH = `${PUBLIC_API_PREFIX}${HEALTH_LIVE_PATH}`;
export const PUBLIC_HEALTH_READY_PATH = `${PUBLIC_API_PREFIX}${HEALTH_READY_PATH}`;

export const TRACE_HEADER = 'x-trace-id';
export const IDEMPOTENCY_HEADER = 'Idempotency-Key';

/** Значения по умолчанию для env-конфигурации сервера. */
export const DEFAULT_SERVER_HOST = '0.0.0.0';
export const DEFAULT_SERVER_PORT = 3000;
export const DEFAULT_DB_POOL_MAX = 10;
export const DEFAULT_JWT_EXPIRES_IN_SECONDS = 3600;
export const DEFAULT_LLM_BASE_URL = 'https://api.deepseek.com';
export const DEFAULT_LLM_MODEL = 'deepseek-chat';
export const DEFAULT_AI_INPUT_PRICE_PER_1M_USD = 0.27;
export const DEFAULT_AI_OUTPUT_PRICE_PER_1M_USD = 1.1;
export const DEFAULT_AI_JOB_BUDGET_USD = 0.5;
export const DEFAULT_AI_DAILY_BUDGET_USD = 5;
export const DEFAULT_AI_MAX_ATTEMPTS = 3;
export const DEFAULT_AI_RETRY_BASE_MS = 500;
export const DEFAULT_AI_STAGE_TIMEOUT_MS = 30_000;
export const DEFAULT_AI_MAX_OUTPUT_TOKENS = 2000;
export const DEFAULT_FAKE_LLM_MODE = 'success';
export const DEFAULT_FAKE_LLM_STAGE = 'idea';
export const DEFAULT_FAKE_LLM_DELAY_MS = 500;
export const DEFAULT_JOBS_QUEUE_NAME = 'reels-pipeline';
export const DEFAULT_PG_BOSS_SCHEMA = 'pgboss';
export const DEFAULT_OUTBOX_DISPATCH_INTERVAL_MS = 1000;
export const DEFAULT_WORKER_LEASE_MS = 60_000;
export const DEFAULT_WORKER_SWEEP_INTERVAL_MS = 5000;
export const DEFAULT_WORKER_HEARTBEAT_MS = 10_000;
export const DEFAULT_WORKER_CONCURRENCY = 1;
