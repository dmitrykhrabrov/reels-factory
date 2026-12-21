import { Injectable } from '@nestjs/common';
import { AppConfigService } from '../config';
import { AppError } from '../common/errors';
import { PrometheusService } from '../metrics/prometheus.service';

export const AI_RATE_LIMIT_WINDOW_SEC = 60;

/**
 * Day 34 (FR-D34-22/23, AC-D34-04): лимит AI-запросов на пользователя.
 * Скользящее окно 60 с по массиву timestamp (как enforceAgentRateLimit в
 * monitoring-auth.service), ключ — user id. Счётчики in-process (один процесс
 * API, без Redis/БД). 0 в RATE_LIMIT_AI_PER_MIN — выключено.
 * Проверка выполняется ПОСЛЕ replay-проверки Idempotency-Key и до создания
 * job/turn/версии (вызывающий слой гарантирует порядок).
 */
@Injectable()
export class AiRateLimitService {
  private readonly hits = new Map<string, number[]>();

  constructor(
    private readonly config: AppConfigService,
    private readonly prometheus: PrometheusService,
  ) {}

  /**
   * Расходует одну единицу лимита или бросает AppError RATE_LIMITED (429):
   * details {scope:'rate_limit', retry_after_sec, limit, window_sec} + Retry-After
   * выставляется AllExceptionsFilter по details.retry_after_sec.
   */
  consume(userId: string, endpoint: string, now = Date.now()): void {
    const c = this.config.get();
    const limit = c.RATE_LIMIT_AI_PER_MIN;
    if (limit <= 0) return;
    const windowMs = AI_RATE_LIMIT_WINDOW_SEC * 1000;
    const recent = (this.hits.get(userId) ?? []).filter((ts) => now - ts < windowMs);
    if (recent.length >= limit) {
      this.hits.set(userId, recent);
      const oldest = recent[0] ?? now;
      const retryAfterSec = Math.max(1, Math.ceil((oldest + windowMs - now) / 1000));
      this.prometheus.incRateLimitRejected(endpoint);
      throw new AppError(
        'RATE_LIMITED',
        429,
        `Слишком много запросов. Повторите через ${retryAfterSec} с.`,
        {
          scope: 'rate_limit',
          retry_after_sec: retryAfterSec,
          limit,
          window_sec: AI_RATE_LIMIT_WINDOW_SEC,
        },
      );
    }
    recent.push(now);
    this.hits.set(userId, recent);
  }

  /** Текущее число запросов пользователя в окне (для тестов/диагностики). */
  count(userId: string, now = Date.now()): number {
    const windowMs = AI_RATE_LIMIT_WINDOW_SEC * 1000;
    return (this.hits.get(userId) ?? []).filter((ts) => now - ts < windowMs).length;
  }

  /** Сброс счётчиков (тесты). */
  reset(): void {
    this.hits.clear();
  }
}
