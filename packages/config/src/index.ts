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
/**
 * Day 34: дешёвая модель (LLM_CHEAP_MODEL). Пустое значение — все вызовы идут
 * на LLM_MODEL. Цена по умолчанию — flash base (0.15/0.60 USD за 1M токенов).
 */
export const DEFAULT_AI_CHEAP_INPUT_PRICE_PER_1M_USD = 0.15;
export const DEFAULT_AI_CHEAP_OUTPUT_PRICE_PER_1M_USD = 0.6;
/** Day 34: кэш AI-ответов (PostgreSQL, ai_response_cache). */
export const DEFAULT_AI_CACHE_TTL_SEC = 86_400;
export const DEFAULT_AI_CACHE_MAX_ENTRIES = 10_000;
/** Day 34: лимит AI-запросов на пользователя (0 — выключено). */
export const DEFAULT_RATE_LIMIT_AI_PER_MIN = 20;
/** Day 34: семафор одновременных LLM-вызовов в процессе API (0 — выключено). */
export const DEFAULT_AI_CONCURRENCY = 2;
/** Day 34: таймаут ожидания job в очереди (0 — выключено). */
export const DEFAULT_AI_QUEUE_WAIT_TIMEOUT_MS = 120_000;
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

// ---------------------------------------------------------------- Sprint 2 / S3-amendment

/**
 * Эмбеддинги (S2-amendment 2026-12-18): локальная ONNX intfloat/multilingual-e5-base,
 * 768. fake — только тесты/локально (в production запрещён). OpenAI embeddings больше
 * не используются; OPENAI_API_KEY для эмбеддингов не требуется.
 */
export const DEFAULT_EMBEDDING_PROVIDER = 'fake';
export const DEFAULT_EMBEDDING_MODEL = 'intfloat/multilingual-e5-base';
export const DEFAULT_EMBEDDING_MODEL_REVISION = '';
export const DEFAULT_EMBEDDING_MODEL_PATH = '';
export const DEFAULT_EMBEDDING_MODEL_SHA256 = '';
export const DEFAULT_EMBEDDING_DIMENSIONS = 768;
export const DEFAULT_EMBEDDING_MAX_TOKENS = 512;
export const DEFAULT_EMBEDDING_QUERY_PREFIX = 'query: ';
export const DEFAULT_EMBEDDING_PASSAGE_PREFIX = 'passage: ';
export const DEFAULT_EMBEDDING_TIMEOUT_MS = 30_000;
export const DEFAULT_EMBEDDING_BATCH_SIZE = 32;
export const DEFAULT_EMBEDDING_MAX_RETRIES = 3;
export const DEFAULT_EMBEDDING_RETRY_BASE_MS = 500;
export const DEFAULT_EMBEDDING_ONNX_THREADS = 2;

/** Исторические S2-константы (OpenAI embeddings 1536) сохранены только для истории/тестов. */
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
export const FIXED_EMBEDDING_DIMENSIONS = 768;
export const HARD_ASSISTANT_MAX_STEPS = 5;

// ---------------------------------------------------------------- Sprint 3

export const DEFAULT_RENDER_QUEUE_NAME = 'reels-render';
export const DEFAULT_RENDER_CONCURRENCY = 1;
export const DEFAULT_RENDER_TIMEOUT_MS = 180_000;
export const DEFAULT_RENDER_MAX_ATTEMPTS = 3;
export const DEFAULT_RENDER_LEASE_MS = 60_000;
export const DEFAULT_RENDER_HEARTBEAT_MS = 10_000;
export const DEFAULT_RENDER_SWEEP_INTERVAL_MS = 5_000;
export const DEFAULT_RENDER_TMP_DIR = '/tmp/reels-render';
export const DEFAULT_FFMPEG_PATH = 'ffmpeg';
export const DEFAULT_FFPROBE_PATH = 'ffprobe';
export const DEFAULT_S3_MEDIA_PREFIX = 'media/';
export const DEFAULT_MUSIC_MAX_FILE_BYTES = 20 * 1024 * 1024;
export const DEFAULT_MUSIC_ALLOWED_MIME = 'audio/mpeg,audio/mp4,audio/aac,audio/ogg,audio/wav,audio/x-wav';
export const DEFAULT_TEMPLATE_MAX_ACTIVE = 20;
export const DEFAULT_TEMPLATE_MAX_SCENES = 6;
export const DEFAULT_TEMPLATE_MAX_DURATION_SEC = 30;

// ---------------------------------------------------------------- Media-RAG (ADR-025)

export const DEFAULT_S3_MEDIA_LIBRARY_PREFIX = 'media-library/';
export const DEFAULT_MEDIA_IMPORT_MAX_FILE_BYTES = 100 * 1024 * 1024;
export const DEFAULT_MEDIA_IMPORT_MAX_BATCH_FILES = 500;
export const DEFAULT_MEDIA_IMPORT_ALLOWED_IMAGE_MIME = 'image/jpeg,image/png,image/webp';
export const DEFAULT_MEDIA_IMPORT_ALLOWED_VIDEO_MIME = 'video/mp4,video/webm,video/quicktime';
export const DEFAULT_MEDIA_IMPORT_ALLOWED_AUDIO_MIME = 'audio/mpeg,audio/mp4,audio/aac,audio/ogg,audio/wav,audio/x-wav';
export const DEFAULT_MEDIA_CANDIDATE_LIMIT = 20;
export const DEFAULT_RRF_K = 60;
export const DEFAULT_MEDIA_VECTOR_MIN_SCORE = 0.2;
export const DEFAULT_MEDIA_LEXICAL_MIN_RANK = 0.0001;
export const DEFAULT_MEDIA_MUSIC_MIN_SCORE = 0.2;
export const DEFAULT_MEDIA_SEARCH_TIMEOUT_MS = 3_000;
export const DEFAULT_STORYBOARD_MAX_TOOL_CALLS = 16;
export const DEFAULT_STORYBOARD_MAX_ROUNDS = 8;
export const DEFAULT_STORYBOARD_TIMEOUT_MS = 120_000;

export const DEFAULT_OBSERVER_QUEUE_NAME = 'reels-observer';
export const DEFAULT_OBSERVER_SCHEDULE_CRON = '0 9 * * *';
export const DEFAULT_OBSERVER_REPORT_PERIOD_HOURS = 24;
export const DEFAULT_OBSERVER_HEALTH_PORT = 3003;
export const DEFAULT_OBSERVER_METRICS_PORT = 9465;
export const DEFAULT_WORKER_METRICS_PORT = 9464;
export const DEFAULT_PROMETHEUS_RETENTION = '30d';
export const DEFAULT_PROMETHEUS_SCRAPE_INTERVAL = '15s';
export const DEFAULT_MONITORING_ERROR_RATE_THRESHOLD = 0.05;
export const DEFAULT_MONITORING_ERROR_RATE_WINDOW_SEC = 300;
export const DEFAULT_MONITORING_ALERT_MIN_REQUESTS = 20;
export const DEFAULT_MONITORING_BUDGET_ALERT_RATIO = 0.8;
export const DEFAULT_MONITORING_ALERT_COOLDOWN_SEC = 1800;
export const DEFAULT_MONITORING_AUDIT_RETENTION_DAYS = 90;
export const DEFAULT_MONITORING_DELIVERY_TIMEOUT_MS = 10_000;
export const DEFAULT_MONITORING_QUEUE_OLDEST_AGE_SEC = 300;
export const DEFAULT_MONITORING_AGENT_RATE_LIMIT_PER_MIN = 60;
