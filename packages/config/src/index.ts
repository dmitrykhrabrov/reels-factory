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

// ---------------------------------------------------------------- Sprint 2

/** Эмбеддинги: OpenAI в prod, fake в тестах/локально (fake запрещён в production). */
export const DEFAULT_EMBEDDING_PROVIDER = 'fake';
export const DEFAULT_OPENAI_BASE_URL = 'https://api.openai.com/v1';
export const DEFAULT_OPENAI_EMBEDDING_MODEL = 'text-embedding-3-large';
export const DEFAULT_OPENAI_EMBEDDING_DIMENSIONS = 1536;
export const DEFAULT_OPENAI_EMBEDDING_TIMEOUT_MS = 30_000;
export const DEFAULT_OPENAI_EMBEDDING_BATCH_SIZE = 64;
export const DEFAULT_OPENAI_EMBEDDING_MAX_RETRIES = 3;
export const DEFAULT_OPENAI_EMBEDDING_RETRY_BASE_MS = 500;
export const DEFAULT_OPENAI_EMBEDDING_PRICE_PER_1M_TOKENS_USD = 0.13;
export const DEFAULT_FAKE_EMBEDDING_MODE = 'success';
export const DEFAULT_FAKE_RAG_MODE = 'success';
export const DEFAULT_FAKE_EMBEDDING_DELAY_MS = 0;
export const DEFAULT_FAKE_TOOL_MODE = 'off';
export const DEFAULT_FAKE_ASSISTANT_MODE = 'success';

export const DEFAULT_ASSISTANT_MAX_STEPS = 5;
export const DEFAULT_ASSISTANT_MAX_HISTORY_MESSAGES = 20;
export const DEFAULT_ASSISTANT_MAX_HISTORY_TOKENS = 8_000;
export const DEFAULT_ASSISTANT_TOTAL_TIMEOUT_MS = 25_000;
export const DEFAULT_ASSISTANT_LLM_TIMEOUT_MS = 10_000;
export const DEFAULT_ASSISTANT_READ_TOOL_TIMEOUT_MS = 5_000;
export const DEFAULT_ASSISTANT_TURN_BUDGET_USD = 0.1;
export const DEFAULT_RAG_CHAT_TURN_BUDGET_USD = 0.05;
export const DEFAULT_RAG_CHAT_TOTAL_TIMEOUT_MS = 20_000;
export const DEFAULT_RAG_CHAT_LLM_TIMEOUT_MS = 15_000;
export const DEFAULT_PENDING_ACTION_TTL_SEC = 600;
export const DEFAULT_PENDING_ACTION_SWEEP_INTERVAL_MS = 60_000;
export const DEFAULT_RAG_TOP_K = 5;
export const DEFAULT_RAG_MIN_SCORE = 0.2;
export const DEFAULT_RAG_CHUNK_SIZE_CHARS = 1_200;
export const DEFAULT_RAG_CHUNK_OVERLAP_CHARS = 200;
export const DEFAULT_RAG_MAX_FILE_BYTES = 20_971_520;
export const DEFAULT_RAG_MAX_PAGES = 500;
export const DEFAULT_RAG_INDEX_MAX_ATTEMPTS = 3;
export const DEFAULT_RAG_INDEX_TIMEOUT_MS = 120_000;
export const DEFAULT_RAG_QUEUE_NAME = 'reels-rag-index';

export const DEFAULT_S3_REGION = 'us-east-1';
export const DEFAULT_S3_BUCKET = 'reels-rag';
export const DEFAULT_S3_PREFIX = 'rag/';
export const DEFAULT_S3_FORCE_PATH_STYLE = true;

/** Порог/лимиты, явно зафиксированные в ТЗ как жёсткие. */
export const FIXED_EMBEDDING_DIMENSIONS = 1536;
export const HARD_ASSISTANT_MAX_STEPS = 5;
