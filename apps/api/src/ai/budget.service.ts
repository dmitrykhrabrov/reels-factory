import { Injectable } from '@nestjs/common';
import { AppConfigService } from '../config';
import { DatabaseService } from '../database/database.service';

export class BudgetExceededError extends Error {
  readonly code = 'BUDGET_EXCEEDED';
  /** Day 34 (FR-D34-24): безопасные детали — область и время сброса бюджета. */
  readonly details?: Record<string, unknown>;
  constructor(message = 'Превышен суточный лимит AI-бюджета (UTC)', details?: Record<string, unknown>) {
    super(message);
    this.name = 'BudgetExceededError';
    this.details = details;
  }
}

export function utcDayStart(now = new Date()): Date {
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
}

/** Ближайшее 00:00 UTC (начало следующих суток) и секунды до него (FR-D34-24). */
export function nextUtcDayReset(now = new Date()): { resetsAt: string; retryAfterSec: number } {
  const next = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 1));
  const retryAfterSec = Math.max(1, Math.ceil((next.getTime() - now.getTime()) / 1000));
  return { resetsAt: next.toISOString(), retryAfterSec };
}

/**
 * Сообщение дневного бюджета по ТЗ FR-D34-24: «Возобновится после 00:00 UTC
 * (через HH:MM)».
 */
export function dailyBudgetMessage(now = new Date()): string {
  const { retryAfterSec } = nextUtcDayReset(now);
  const hours = Math.floor(retryAfterSec / 3600);
  const minutes = Math.floor((retryAfterSec % 3600) / 60);
  const hhmm = `${String(hours).padStart(2, '0')}:${String(minutes).padStart(2, '0')}`;
  return `Превышен суточный лимит AI-бюджета (UTC). Возобновится после 00:00 UTC (через ${hhmm}).`;
}

/**
 * Общий дневной бюджет AI_DAILY_BUDGET_USD: job AI (ai.response) + assistant
 * (assistant.llm.call) + стилевой профиль (style_profile.llm.call) + RAG LLM
 * (rag.chat.llm.call) + embeddings/поиск (rag.embedding.call, rag.search).
 * Стоимость ретраев учитывается, т.к. пишется в события по каждой попытке/батчу.
 */
@Injectable()
export class BudgetService {
  constructor(
    private readonly database: DatabaseService,
    private readonly config: AppConfigService,
  ) {}

  async dailyCostUsd(now = new Date()): Promise<number> {
    const dayStart = utcDayStart(now);
    const result = await this.database.pool.query(
      `SELECT (
         COALESCE((SELECT SUM(cost_usd) FROM job_events
                   WHERE created_at >= $1 AND cost_usd IS NOT NULL
                     AND event IN ('ai.response', 'assistant.llm.call', 'style_profile.llm.call')), 0)
         +
         COALESCE((SELECT SUM(cost_usd) FROM rag_document_events
                   WHERE created_at >= $1 AND cost_usd IS NOT NULL
                     AND event IN ('rag.embedding.call', 'rag.search', 'rag.chat.llm.call')), 0)
       )::float8 AS total`,
      [dayStart],
    );
    return Number((result.rows[0] as { total?: unknown } | undefined)?.total ?? 0);
  }

  /** Безопасные детали дневного бюджета: scope=daily, resets_at (00:00 UTC ISO), retry_after_sec. */
  dailyDetails(now = new Date()): Record<string, unknown> {
    const { resetsAt, retryAfterSec } = nextUtcDayReset(now);
    return { scope: 'daily', resets_at: resetsAt, retry_after_sec: retryAfterSec };
  }

  /** Проверка до вызова провайдера/эмбеддинга; после исчерпания вызов не делается. */
  async assertDailyBudget(message?: string): Promise<void> {
    const limit = this.config.get().AI_DAILY_BUDGET_USD;
    const now = new Date();
    const details = this.dailyDetails(now);
    if (limit <= 0) throw new BudgetExceededError(message ?? dailyBudgetMessage(now), details);
    const daily = await this.dailyCostUsd(now);
    if (daily >= limit) throw new BudgetExceededError(message ?? dailyBudgetMessage(now), details);
  }

  /**
   * Day 34 (FR-D34-24): проверка до создания job в POST /v1/jobs (после
   * валидации/идемпотентности, до вставки). При исчерпании — 429 BUDGET_EXCEEDED
   * с resets_at/retry_after_sec; job/job.created не создаются.
   */
  async assertDailyBudgetForNewJob(): Promise<void> {
    const limit = this.config.get().AI_DAILY_BUDGET_USD;
    const now = new Date();
    const details = this.dailyDetails(now);
    if (limit <= 0) throw new BudgetExceededError(dailyBudgetMessage(now), details);
    const daily = await this.dailyCostUsd(now);
    if (daily >= limit) throw new BudgetExceededError(dailyBudgetMessage(now), details);
  }

  assertTurnBudget(currentCostUsd: number, limitUsd: number): void {
    if (limitUsd <= 0 || currentCostUsd >= limitUsd) {
      throw new BudgetExceededError('Превышен бюджет turn', { scope: 'turn' });
    }
  }
}
