import { hostname } from 'node:os';
import { randomUUID } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import {
  DEFAULT_AI_CACHE_MAX_ENTRIES,
  DEFAULT_AI_CACHE_TTL_SEC,
  DEFAULT_AI_CHEAP_INPUT_PRICE_PER_1M_USD,
  DEFAULT_AI_CHEAP_OUTPUT_PRICE_PER_1M_USD,
  DEFAULT_AI_CONCURRENCY,
  DEFAULT_AI_DAILY_BUDGET_USD,
  DEFAULT_AI_INPUT_PRICE_PER_1M_USD,
  DEFAULT_AI_JOB_BUDGET_USD,
  DEFAULT_AI_MAX_ATTEMPTS,
  DEFAULT_AI_MAX_OUTPUT_TOKENS,
  DEFAULT_AI_OUTPUT_PRICE_PER_1M_USD,
  DEFAULT_AI_QUEUE_WAIT_TIMEOUT_MS,
  DEFAULT_AI_RETRY_BASE_MS,
  DEFAULT_AI_STAGE_TIMEOUT_MS,
  DEFAULT_RATE_LIMIT_AI_PER_MIN,
  DEFAULT_ASSISTANT_LLM_TIMEOUT_MS,
  DEFAULT_ASSISTANT_MAX_HISTORY_MESSAGES,
  DEFAULT_ASSISTANT_MAX_HISTORY_TOKENS,
  DEFAULT_ASSISTANT_MAX_STEPS,
  DEFAULT_ASSISTANT_READ_TOOL_TIMEOUT_MS,
  DEFAULT_ASSISTANT_TOTAL_TIMEOUT_MS,
  DEFAULT_ASSISTANT_TURN_BUDGET_USD,
  DEFAULT_DB_POOL_MAX,
  DEFAULT_EMBEDDING_BATCH_SIZE,
  DEFAULT_EMBEDDING_DIMENSIONS,
  DEFAULT_EMBEDDING_MAX_RETRIES,
  DEFAULT_EMBEDDING_MAX_TOKENS,
  DEFAULT_EMBEDDING_MODEL,
  DEFAULT_EMBEDDING_ONNX_THREADS,
  DEFAULT_EMBEDDING_PASSAGE_PREFIX,
  DEFAULT_EMBEDDING_PROVIDER,
  DEFAULT_EMBEDDING_QUERY_PREFIX,
  DEFAULT_EMBEDDING_RETRY_BASE_MS,
  DEFAULT_EMBEDDING_TIMEOUT_MS,
  DEFAULT_FAKE_ASSISTANT_MODE,
  DEFAULT_FAKE_EMBEDDING_DELAY_MS,
  DEFAULT_FAKE_EMBEDDING_MODE,
  DEFAULT_FAKE_LLM_DELAY_MS,
  DEFAULT_FAKE_LLM_MODE,
  DEFAULT_FAKE_LLM_STAGE,
  DEFAULT_FAKE_RAG_MODE,
  DEFAULT_FAKE_TOOL_MODE,
  DEFAULT_FFMPEG_PATH,
  DEFAULT_FFPROBE_PATH,
  DEFAULT_JOBS_QUEUE_NAME,
  DEFAULT_JWT_EXPIRES_IN_SECONDS,
  DEFAULT_LLM_BASE_URL,
  DEFAULT_LLM_MODEL,
  DEFAULT_MONITORING_AGENT_RATE_LIMIT_PER_MIN,
  DEFAULT_MONITORING_ALERT_COOLDOWN_SEC,
  DEFAULT_MONITORING_ALERT_MIN_REQUESTS,
  DEFAULT_MONITORING_AUDIT_RETENTION_DAYS,
  DEFAULT_MONITORING_BUDGET_ALERT_RATIO,
  DEFAULT_MONITORING_DELIVERY_TIMEOUT_MS,
  DEFAULT_MONITORING_ERROR_RATE_THRESHOLD,
  DEFAULT_MONITORING_ERROR_RATE_WINDOW_SEC,
  DEFAULT_MONITORING_QUEUE_OLDEST_AGE_SEC,
  DEFAULT_MEDIA_CANDIDATE_LIMIT,
  DEFAULT_MEDIA_IMPORT_ALLOWED_AUDIO_MIME,
  DEFAULT_MEDIA_IMPORT_ALLOWED_IMAGE_MIME,
  DEFAULT_MEDIA_IMPORT_ALLOWED_VIDEO_MIME,
  DEFAULT_MEDIA_IMPORT_MAX_BATCH_FILES,
  DEFAULT_MEDIA_IMPORT_MAX_FILE_BYTES,
  DEFAULT_MEDIA_LEXICAL_MIN_RANK,
  DEFAULT_MEDIA_MUSIC_MIN_SCORE,
  DEFAULT_MEDIA_SEARCH_TIMEOUT_MS,
  DEFAULT_MEDIA_VECTOR_MIN_SCORE,
  DEFAULT_RRF_K,
  DEFAULT_S3_MEDIA_LIBRARY_PREFIX,
  DEFAULT_STORYBOARD_MAX_ROUNDS,
  DEFAULT_STORYBOARD_MAX_TOOL_CALLS,
  DEFAULT_STORYBOARD_TIMEOUT_MS,
  DEFAULT_MUSIC_ALLOWED_MIME,
  DEFAULT_MUSIC_MAX_FILE_BYTES,
  DEFAULT_OBSERVER_HEALTH_PORT,
  DEFAULT_OBSERVER_METRICS_PORT,
  DEFAULT_OBSERVER_QUEUE_NAME,
  DEFAULT_OBSERVER_REPORT_PERIOD_HOURS,
  DEFAULT_OBSERVER_SCHEDULE_CRON,
  DEFAULT_OUTBOX_DISPATCH_INTERVAL_MS,
  DEFAULT_PENDING_ACTION_SWEEP_INTERVAL_MS,
  DEFAULT_PENDING_ACTION_TTL_SEC,
  DEFAULT_PG_BOSS_SCHEMA,
  DEFAULT_PROMETHEUS_RETENTION,
  DEFAULT_PROMETHEUS_SCRAPE_INTERVAL,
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
  DEFAULT_RENDER_CONCURRENCY,
  DEFAULT_RENDER_HEARTBEAT_MS,
  DEFAULT_RENDER_LEASE_MS,
  DEFAULT_RENDER_MAX_ATTEMPTS,
  DEFAULT_RENDER_QUEUE_NAME,
  DEFAULT_RENDER_SWEEP_INTERVAL_MS,
  DEFAULT_RENDER_TIMEOUT_MS,
  DEFAULT_RENDER_TMP_DIR,
  DEFAULT_S3_BUCKET,
  DEFAULT_S3_FORCE_PATH_STYLE,
  DEFAULT_S3_MEDIA_PREFIX,
  DEFAULT_S3_PREFIX,
  DEFAULT_S3_REGION,
  DEFAULT_SERVER_HOST,
  DEFAULT_SERVER_PORT,
  DEFAULT_TEMPLATE_MAX_ACTIVE,
  DEFAULT_TEMPLATE_MAX_DURATION_SEC,
  DEFAULT_TEMPLATE_MAX_SCENES,
  DEFAULT_WORKER_CONCURRENCY,
  DEFAULT_WORKER_HEARTBEAT_MS,
  DEFAULT_WORKER_LEASE_MS,
  DEFAULT_WORKER_METRICS_PORT,
  DEFAULT_WORKER_SWEEP_INTERVAL_MS,
  FIXED_EMBEDDING_DIMENSIONS,
  HARD_ASSISTANT_MAX_STEPS,
} from '@reels/config';
import { z } from 'zod';

// Sprint 3.5: лимиты фиксированных медиа шаблонов и имена Remotion-контура.
// Значения по умолчанию — TZ §4.2/§11; production-значения задаются только env VPS.
const DEFAULT_TEMPLATE_MEDIA_MAX_IMAGE_BYTES = 10 * 1024 * 1024;
const DEFAULT_TEMPLATE_MEDIA_MAX_VIDEO_BYTES = 100 * 1024 * 1024;
const DEFAULT_TEMPLATE_MEDIA_MAX_IMAGE_SIDE_PX = 4096;
const DEFAULT_TEMPLATE_MEDIA_MAX_VIDEO_DURATION_SEC = 30;
const DEFAULT_TEMPLATE_MEDIA_ALLOWED_IMAGE_MIME = 'image/jpeg,image/png,image/webp';
const DEFAULT_TEMPLATE_MEDIA_ALLOWED_VIDEO_MIME = 'video/mp4,video/webm';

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
  // Day 34: дешёвая модель под тем же ключом/базовым URL; пусто — всё на LLM_MODEL.
  LLM_CHEAP_MODEL: optionalString,
  AI_INPUT_PRICE_PER_1M_USD: z.coerce.number().min(0).default(DEFAULT_AI_INPUT_PRICE_PER_1M_USD),
  AI_OUTPUT_PRICE_PER_1M_USD: z.coerce.number().min(0).default(DEFAULT_AI_OUTPUT_PRICE_PER_1M_USD),
  AI_CHEAP_INPUT_PRICE_PER_1M_USD: z.coerce
    .number()
    .min(0)
    .default(DEFAULT_AI_CHEAP_INPUT_PRICE_PER_1M_USD),
  AI_CHEAP_OUTPUT_PRICE_PER_1M_USD: z.coerce
    .number()
    .min(0)
    .default(DEFAULT_AI_CHEAP_OUTPUT_PRICE_PER_1M_USD),
  // Day 34: кэш ответов (PostgreSQL). Пусто/не задано — true вне fake, false в fake.
  AI_CACHE_ENABLED: z
    .enum(['true', 'false'])
    .optional()
    .transform((v) => (v === undefined ? undefined : v === 'true')),
  AI_CACHE_TTL_SEC: z.coerce
    .number()
    .int()
    .min(0)
    .max(365 * 86_400)
    .default(DEFAULT_AI_CACHE_TTL_SEC),
  AI_CACHE_MAX_ENTRIES: z.coerce
    .number()
    .int()
    .min(0)
    .max(10_000_000)
    .default(DEFAULT_AI_CACHE_MAX_ENTRIES),
  // Day 34: лимит AI-запросов на пользователя (0 — выключено).
  RATE_LIMIT_AI_PER_MIN: z.coerce
    .number()
    .int()
    .min(0)
    .max(6000)
    .default(DEFAULT_RATE_LIMIT_AI_PER_MIN),
  // Day 34: семафор одновременных LLM-вызовов в процессе API (0 — выключено).
  AI_CONCURRENCY: z.coerce.number().int().min(0).max(16).default(DEFAULT_AI_CONCURRENCY),
  // Day 34: таймаут ожидания job в очереди (0 — выключено).
  AI_QUEUE_WAIT_TIMEOUT_MS: z.coerce
    .number()
    .int()
    .min(0)
    .max(86_400_000)
    .default(DEFAULT_AI_QUEUE_WAIT_TIMEOUT_MS),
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
      // F-16: детерминированные сценарии стилевого LLM (только тесты/локально).
      'invalid_schema',
      'copy_violation',
      'timeout',
      'slow',
      // F-18/A: детерминированные сценарии repair (только тесты/локально).
      'repair_once',
      'repair_partial',
      'repair_stuck',
      // F-18 residual: max-тексты ровно на maxChars (регрессия caption 80/42, hook 60/72).
      'max_texts',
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

  // ------------------------------------------------------------ Sprint 2 / S3-amendment
  // Production embeddings — локальная ONNX e5-base/768. openai не действует.
  EMBEDDING_PROVIDER: z.enum(['local', 'fake']).default(DEFAULT_EMBEDDING_PROVIDER),
  EMBEDDING_MODEL: z.string().min(1).default(DEFAULT_EMBEDDING_MODEL),
  EMBEDDING_MODEL_REVISION: optionalString,
  EMBEDDING_MODEL_PATH: optionalString,
  /** Относительный путь выбранного ONNX-файла в артефакте (quantized: onnx/model_quantized.onnx). */
  EMBEDDING_MODEL_FILE: optionalString,
  EMBEDDING_MODEL_SHA256: optionalString,
  EMBEDDING_DIMENSIONS: z.coerce
    .number()
    .int()
    .default(DEFAULT_EMBEDDING_DIMENSIONS)
    .refine((v) => v === FIXED_EMBEDDING_DIMENSIONS, {
      message: `EMBEDDING_DIMENSIONS должен быть ${FIXED_EMBEDDING_DIMENSIONS} (e5-base; OpenAI 1536 не используется)`,
    }),
  EMBEDDING_MAX_TOKENS: z.coerce.number().int().min(64).max(512).default(DEFAULT_EMBEDDING_MAX_TOKENS),
  EMBEDDING_QUERY_PREFIX: z.string().max(64).default(DEFAULT_EMBEDDING_QUERY_PREFIX),
  EMBEDDING_PASSAGE_PREFIX: z.string().max(64).default(DEFAULT_EMBEDDING_PASSAGE_PREFIX),
  EMBEDDING_TIMEOUT_MS: z.coerce
    .number()
    .int()
    .min(1000)
    .max(120_000)
    .default(DEFAULT_EMBEDDING_TIMEOUT_MS),
  EMBEDDING_BATCH_SIZE: z.coerce.number().int().min(1).max(256).default(DEFAULT_EMBEDDING_BATCH_SIZE),
  EMBEDDING_MAX_RETRIES: z.coerce.number().int().min(0).max(5).default(DEFAULT_EMBEDDING_MAX_RETRIES),
  EMBEDDING_RETRY_BASE_MS: z.coerce.number().int().min(0).max(60_000).default(DEFAULT_EMBEDDING_RETRY_BASE_MS),
  EMBEDDING_ONNX_THREADS: z.coerce.number().int().min(1).max(16).default(DEFAULT_EMBEDDING_ONNX_THREADS),
  /** Исторические S2-имена принимаются только для совместимости .env и не используются. */
  OPENAI_API_KEY: optionalString,
  OPENAI_EMBEDDING_MODEL: optionalString,
  OPENAI_EMBEDDING_DIMENSIONS: optionalString,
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
  S3_MEDIA_PREFIX: z.string().max(200).default(DEFAULT_S3_MEDIA_PREFIX),

  // ------------------------------------------------------------ Media-RAG (ADR-025)
  S3_MEDIA_LIBRARY_PREFIX: z.string().min(1).max(200).default(DEFAULT_S3_MEDIA_LIBRARY_PREFIX),
  MEDIA_IMPORT_MAX_FILE_BYTES: z.coerce
    .number()
    .int()
    .min(1024)
    .max(2 * 1024 * 1024 * 1024)
    .default(DEFAULT_MEDIA_IMPORT_MAX_FILE_BYTES),
  MEDIA_IMPORT_MAX_BATCH_FILES: z.coerce
    .number()
    .int()
    .min(1)
    .max(10_000)
    .default(DEFAULT_MEDIA_IMPORT_MAX_BATCH_FILES),
  MEDIA_IMPORT_ALLOWED_IMAGE_MIME: z.string().min(1).max(1000).default(DEFAULT_MEDIA_IMPORT_ALLOWED_IMAGE_MIME),
  MEDIA_IMPORT_ALLOWED_VIDEO_MIME: z.string().min(1).max(1000).default(DEFAULT_MEDIA_IMPORT_ALLOWED_VIDEO_MIME),
  MEDIA_IMPORT_ALLOWED_AUDIO_MIME: z.string().min(1).max(1000).default(DEFAULT_MEDIA_IMPORT_ALLOWED_AUDIO_MIME),
  MEDIA_CANDIDATE_LIMIT: z.coerce.number().int().min(5).max(100).default(DEFAULT_MEDIA_CANDIDATE_LIMIT),
  RRF_K: z.coerce.number().int().min(1).max(1000).default(DEFAULT_RRF_K),
  MEDIA_VECTOR_MIN_SCORE: z.coerce.number().min(-1).max(1).default(DEFAULT_MEDIA_VECTOR_MIN_SCORE),
  MEDIA_LEXICAL_MIN_RANK: z.coerce.number().min(0).max(1000).default(DEFAULT_MEDIA_LEXICAL_MIN_RANK),
  MEDIA_MUSIC_MIN_SCORE: z.coerce.number().min(-1).max(1).default(DEFAULT_MEDIA_MUSIC_MIN_SCORE),
  MEDIA_SEARCH_TIMEOUT_MS: z.coerce
    .number()
    .int()
    .min(100)
    .max(60_000)
    .default(DEFAULT_MEDIA_SEARCH_TIMEOUT_MS),
  STORYBOARD_MAX_TOOL_CALLS: z.coerce
    .number()
    .int()
    .min(1)
    .max(100)
    .default(DEFAULT_STORYBOARD_MAX_TOOL_CALLS),
  STORYBOARD_MAX_ROUNDS: z.coerce.number().int().min(1).max(50).default(DEFAULT_STORYBOARD_MAX_ROUNDS),
  STORYBOARD_TIMEOUT_MS: z.coerce
    .number()
    .int()
    .min(1000)
    .max(600_000)
    .default(DEFAULT_STORYBOARD_TIMEOUT_MS),

  // ------------------------------------------------------------ Sprint 3: media
  RENDER_QUEUE_NAME: z.string().min(1).max(100).default(DEFAULT_RENDER_QUEUE_NAME),
  RENDER_CONCURRENCY: z.coerce.number().int().min(1).max(1).default(DEFAULT_RENDER_CONCURRENCY),
  RENDER_TIMEOUT_MS: z.coerce.number().int().min(1000).max(1_800_000).default(DEFAULT_RENDER_TIMEOUT_MS),
  RENDER_MAX_ATTEMPTS: z.coerce.number().int().min(1).max(5).default(DEFAULT_RENDER_MAX_ATTEMPTS),
  RENDER_LEASE_MS: z.coerce.number().int().min(1000).max(1_800_000).default(DEFAULT_RENDER_LEASE_MS),
  RENDER_HEARTBEAT_MS: z.coerce.number().int().min(200).max(600_000).default(DEFAULT_RENDER_HEARTBEAT_MS),
  RENDER_SWEEP_INTERVAL_MS: z.coerce.number().int().min(100).max(600_000).default(DEFAULT_RENDER_SWEEP_INTERVAL_MS),
  RENDER_TMP_DIR: z.string().min(1).max(500).default(DEFAULT_RENDER_TMP_DIR),
  RENDER_FONT_PATH: optionalString,
  FFMPEG_PATH: z.string().min(1).max(500).default(DEFAULT_FFMPEG_PATH),
  FFPROBE_PATH: z.string().min(1).max(500).default(DEFAULT_FFPROBE_PATH),
  MUSIC_MAX_FILE_BYTES: z.coerce.number().int().min(1024).max(200 * 1024 * 1024).default(DEFAULT_MUSIC_MAX_FILE_BYTES),
  MUSIC_ALLOWED_MIME: z.string().min(1).max(1000).default(DEFAULT_MUSIC_ALLOWED_MIME),
  TEMPLATE_MAX_ACTIVE: z.coerce.number().int().min(1).max(20).default(DEFAULT_TEMPLATE_MAX_ACTIVE),
  TEMPLATE_MAX_SCENES: z.coerce.number().int().min(3).max(6).default(DEFAULT_TEMPLATE_MAX_SCENES),
  TEMPLATE_MAX_DURATION_SEC: z.coerce.number().int().min(1).max(30).default(DEFAULT_TEMPLATE_MAX_DURATION_SEC),
  // ------------------------------------------------------------ Sprint 3.5: template media / Remotion (env contract)
  TEMPLATE_MEDIA_MAX_IMAGE_BYTES: z.coerce
    .number()
    .int()
    .min(1024)
    .max(100 * 1024 * 1024)
    .default(DEFAULT_TEMPLATE_MEDIA_MAX_IMAGE_BYTES),
  TEMPLATE_MEDIA_MAX_VIDEO_BYTES: z.coerce
    .number()
    .int()
    .min(1024)
    .max(500 * 1024 * 1024)
    .default(DEFAULT_TEMPLATE_MEDIA_MAX_VIDEO_BYTES),
  TEMPLATE_MEDIA_MAX_IMAGE_SIDE_PX: z.coerce
    .number()
    .int()
    .min(16)
    .max(16_384)
    .default(DEFAULT_TEMPLATE_MEDIA_MAX_IMAGE_SIDE_PX),
  TEMPLATE_MEDIA_MAX_VIDEO_DURATION_SEC: z.coerce
    .number()
    .int()
    .min(1)
    .max(600)
    .default(DEFAULT_TEMPLATE_MEDIA_MAX_VIDEO_DURATION_SEC),
  TEMPLATE_MEDIA_ALLOWED_IMAGE_MIME: z
    .string()
    .min(1)
    .max(500)
    .default(DEFAULT_TEMPLATE_MEDIA_ALLOWED_IMAGE_MIME),
  TEMPLATE_MEDIA_ALLOWED_VIDEO_MIME: z
    .string()
    .min(1)
    .max(500)
    .default(DEFAULT_TEMPLATE_MEDIA_ALLOWED_VIDEO_MIME),
  // Remotion-контур (S3.5): имена фиксированы ТЗ §11; движок подключается отдельно.
  REMOTION_BUNDLE_DIR: optionalString,
  REMOTION_CHROMIUM_PATH: optionalString,
  REMOTION_FONTS_DIR: optionalString,
  REMOTION_CONCURRENCY: z.coerce.number().int().min(1).max(16).default(1),
  REMOTION_DISABLE_SANDBOX: z
    .enum(['true', 'false'])
    .default('false')
    .transform((v) => v === 'true'),

  // ------------------------------------------------------------ Sprint 3: monitoring
  METRICS_ENABLED: z
    .enum(['true', 'false'])
    .default('true')
    .transform((v) => v === 'true'),
  WORKER_METRICS_PORT: z.coerce.number().int().min(1).max(65535).default(DEFAULT_WORKER_METRICS_PORT),
  PROMETHEUS_IMAGE: optionalString,
  GRAFANA_IMAGE: optionalString,
  PROMETHEUS_RETENTION: z.string().min(1).max(50).default(DEFAULT_PROMETHEUS_RETENTION),
  PROMETHEUS_SCRAPE_INTERVAL: z.string().min(1).max(50).default(DEFAULT_PROMETHEUS_SCRAPE_INTERVAL),
  PROMETHEUS_URL: z.string().url().optional(),
  GRAFANA_ADMIN_USER: optionalString,
  GRAFANA_ADMIN_PASSWORD: optionalString,
  GRAFANA_ROOT_URL: optionalString,
  MONITORING_AGENT_TOKEN: optionalString,
  MONITORING_AGENT_PROFILE_ID: optionalString,
  MONITORING_AGENT_RATE_LIMIT_PER_MIN: z.coerce
    .number()
    .int()
    .min(1)
    .max(6000)
    .default(DEFAULT_MONITORING_AGENT_RATE_LIMIT_PER_MIN),
  MONITORING_API_URL: z.string().url().optional(),
  OBSERVER_SERVICE_TOKEN: optionalString,
  OBSERVER_DATABASE_URL: optionalString,
  OBSERVER_AUDIT_API_URL: z.string().url().optional(),
  OBSERVER_SCHEDULE_CRON: z.string().min(1).max(120).default(DEFAULT_OBSERVER_SCHEDULE_CRON),
  OBSERVER_REPORT_PERIOD_HOURS: z.coerce.number().int().min(1).max(720).default(DEFAULT_OBSERVER_REPORT_PERIOD_HOURS),
  OBSERVER_QUEUE_NAME: z.string().min(1).max(100).default(DEFAULT_OBSERVER_QUEUE_NAME),
  OBSERVER_HEALTH_PORT: z.coerce.number().int().min(1).max(65535).default(DEFAULT_OBSERVER_HEALTH_PORT),
  OBSERVER_METRICS_PORT: z.coerce.number().int().min(1).max(65535).default(DEFAULT_OBSERVER_METRICS_PORT),
  OBSERVER_ALERT_INTERVAL_MS: z.coerce.number().int().min(1000).max(600_000).default(60_000),
  MONITORING_ERROR_RATE_THRESHOLD: z.coerce
    .number()
    .min(0)
    .max(1)
    .default(DEFAULT_MONITORING_ERROR_RATE_THRESHOLD),
  MONITORING_ERROR_RATE_WINDOW_SEC: z.coerce
    .number()
    .int()
    .min(60)
    .max(86_400)
    .default(DEFAULT_MONITORING_ERROR_RATE_WINDOW_SEC),
  MONITORING_ALERT_MIN_REQUESTS: z.coerce.number().int().min(1).max(1_000_000).default(DEFAULT_MONITORING_ALERT_MIN_REQUESTS),
  MONITORING_BUDGET_ALERT_RATIO: z.coerce.number().min(0).max(1).default(DEFAULT_MONITORING_BUDGET_ALERT_RATIO),
  MONITORING_ALERT_COOLDOWN_SEC: z.coerce
    .number()
    .int()
    .min(0)
    .max(86_400)
    .default(DEFAULT_MONITORING_ALERT_COOLDOWN_SEC),
  MONITORING_AUDIT_RETENTION_DAYS: z.coerce
    .number()
    .int()
    .min(1)
    .max(3650)
    .default(DEFAULT_MONITORING_AUDIT_RETENTION_DAYS),
  MONITORING_REPORT_CHANNEL: z.enum(['telegram']).default('telegram'),
  TELEGRAM_BOT_TOKEN: optionalString,
  TELEGRAM_CHAT_ID: optionalString,
  TELEGRAM_API_BASE_URL: z.string().url().default('https://api.telegram.org'),
  MONITORING_DELIVERY_TIMEOUT_MS: z.coerce
    .number()
    .int()
    .min(1000)
    .max(120_000)
    .default(DEFAULT_MONITORING_DELIVERY_TIMEOUT_MS),
  MONITORING_QUEUE_OLDEST_AGE_SEC: z.coerce
    .number()
    .int()
    .min(10)
    .max(86_400)
    .default(DEFAULT_MONITORING_QUEUE_OLDEST_AGE_SEC),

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

  // ---------------------------------------------------------- Sprint 2 / S3-amendment
  if (isProduction && e.EMBEDDING_PROVIDER === 'fake') {
    configIssues.push('EMBEDDING_PROVIDER=fake запрещён в production');
  }
  if (isProduction && e.EMBEDDING_PROVIDER !== 'local') {
    configIssues.push('EMBEDDING_PROVIDER в production должен быть local (e5-base/768)');
  }
  if (e.EMBEDDING_PROVIDER === 'local' && !e.EMBEDDING_MODEL_PATH) {
    // Путь по умолчанию подставляется в LocalOnnxEmbeddingClient; в production он должен
    // быть закреплён в образе/манифесте. Явная ошибка — на readiness, а не тихая подмена.
    if (isProduction) configIssues.push('EMBEDDING_MODEL_PATH обязателен для локальной модели в production');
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

  // Day 34 (FR-D34-15): кэш по умолчанию включён вне fake и выключен в fake.
  const cacheEnabled = e.AI_CACHE_ENABLED ?? e.LLM_PROVIDER !== 'fake';

  return {
    ...e,
    AI_CACHE_ENABLED: cacheEnabled,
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
