import { z } from 'zod';
import {
  DEFAULT_MONITORING_ALERT_COOLDOWN_SEC,
  DEFAULT_MONITORING_ALERT_MIN_REQUESTS,
  DEFAULT_MONITORING_AUDIT_RETENTION_DAYS,
  DEFAULT_MONITORING_BUDGET_ALERT_RATIO,
  DEFAULT_MONITORING_DELIVERY_TIMEOUT_MS,
  DEFAULT_MONITORING_ERROR_RATE_THRESHOLD,
  DEFAULT_MONITORING_ERROR_RATE_WINDOW_SEC,
  DEFAULT_MONITORING_QUEUE_OLDEST_AGE_SEC,
  DEFAULT_OBSERVER_HEALTH_PORT,
  DEFAULT_OBSERVER_METRICS_PORT,
  DEFAULT_OBSERVER_QUEUE_NAME,
  DEFAULT_OBSERVER_REPORT_PERIOD_HOURS,
  DEFAULT_OBSERVER_SCHEDULE_CRON,
} from '@reels/config';

const optionalString = z
  .string()
  .optional()
  .transform((v) => (v === undefined || v.trim() === '' ? undefined : v));

/**
 * Узкий env-конфиг observer. Observer не получает бизнес-DATABASE_URL, LLM/
 * OpenAI/S3-ключи и не использует полный AppModule: только monitoring API,
 * audit-endpoint, Telegram и отдельное соединение для очереди reels-observer.
 */
const observerEnvSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  LOG_LEVEL: z.string().optional(),
  OBSERVER_DATABASE_URL: optionalString,
  MONITORING_API_URL: z.string().url().default('http://api:3000'),
  OBSERVER_AUDIT_API_URL: z.string().url().default('http://api:3000'),
  MONITORING_AGENT_TOKEN: z.string().min(1, 'MONITORING_AGENT_TOKEN обязателен'),
  OBSERVER_SERVICE_TOKEN: z.string().min(1, 'OBSERVER_SERVICE_TOKEN обязателен'),
  MONITORING_AGENT_PROFILE_ID: optionalString,
  OBSERVER_QUEUE_NAME: z.string().min(1).max(100).default(DEFAULT_OBSERVER_QUEUE_NAME),
  OBSERVER_SCHEDULE_CRON: z.string().min(1).max(120).default(DEFAULT_OBSERVER_SCHEDULE_CRON),
  OBSERVER_REPORT_PERIOD_HOURS: z.coerce.number().int().min(1).max(720).default(DEFAULT_OBSERVER_REPORT_PERIOD_HOURS),
  OBSERVER_HEALTH_PORT: z.coerce.number().int().min(1).max(65535).default(DEFAULT_OBSERVER_HEALTH_PORT),
  OBSERVER_METRICS_PORT: z.coerce.number().int().min(1).max(65535).default(DEFAULT_OBSERVER_METRICS_PORT),
  OBSERVER_ALERT_INTERVAL_MS: z.coerce.number().int().min(1000).max(600_000).default(60_000),
  OBSERVER_PENDING_REPORT_INTERVAL_MS: z.coerce.number().int().min(1000).max(600_000).default(10_000),
  OBSERVER_HTTP_TIMEOUT_MS: z.coerce.number().int().min(500).max(60_000).default(5_000),
  MONITORING_ERROR_RATE_THRESHOLD: z.coerce.number().min(0).max(1).default(DEFAULT_MONITORING_ERROR_RATE_THRESHOLD),
  MONITORING_ERROR_RATE_WINDOW_SEC: z.coerce.number().int().min(60).max(86_400).default(DEFAULT_MONITORING_ERROR_RATE_WINDOW_SEC),
  MONITORING_ALERT_MIN_REQUESTS: z.coerce.number().int().min(1).max(1_000_000).default(DEFAULT_MONITORING_ALERT_MIN_REQUESTS),
  MONITORING_BUDGET_ALERT_RATIO: z.coerce.number().min(0).max(1).default(DEFAULT_MONITORING_BUDGET_ALERT_RATIO),
  MONITORING_ALERT_COOLDOWN_SEC: z.coerce.number().int().min(0).max(86_400).default(DEFAULT_MONITORING_ALERT_COOLDOWN_SEC),
  MONITORING_QUEUE_OLDEST_AGE_SEC: z.coerce
    .number()
    .int()
    .min(10)
    .max(86_400)
    .default(DEFAULT_MONITORING_QUEUE_OLDEST_AGE_SEC),
  MONITORING_AUDIT_RETENTION_DAYS: z.coerce
    .number()
    .int()
    .min(1)
    .max(3650)
    .default(DEFAULT_MONITORING_AUDIT_RETENTION_DAYS),
  MONITORING_DELIVERY_TIMEOUT_MS: z.coerce
    .number()
    .int()
    .min(1000)
    .max(120_000)
    .default(DEFAULT_MONITORING_DELIVERY_TIMEOUT_MS),
  TELEGRAM_BOT_TOKEN: optionalString,
  TELEGRAM_CHAT_ID: optionalString,
  TELEGRAM_API_BASE_URL: z.string().url().default('https://api.telegram.org'),
  OBSERVER_DELIVERY_MAX_ATTEMPTS: z.coerce.number().int().min(1).max(10).default(3),
  OBSERVER_DELIVERY_RETRY_BASE_MS: z.coerce.number().int().min(0).max(60_000).default(500),
  WORKER_HEARTBEAT_MS_FOR_ALERTS: z.coerce.number().int().min(1000).max(600_000).default(10_000),
});

export type ObserverConfig = z.infer<typeof observerEnvSchema>;

export function loadObserverConfig(env: NodeJS.ProcessEnv = process.env): ObserverConfig {
  const parsed = observerEnvSchema.safeParse(env);
  if (!parsed.success) {
    const details = parsed.error.issues.map((i) => `${i.path.join('.') || 'env'}: ${i.message}`).join('; ');
    throw new Error(`Некорректная конфигурация observer: ${details}`);
  }
  return parsed.data;
}
