import { Injectable } from '@nestjs/common';
import { AppConfigService } from '../config';
import { DatabaseService } from '../database/database.service';

export class BudgetExceededError extends Error {
  readonly code = 'BUDGET_EXCEEDED';
  constructor(message = 'Превышен суточный лимит AI-бюджета (UTC)') {
    super(message);
    this.name = 'BudgetExceededError';
  }
}

export function utcDayStart(now = new Date()): Date {
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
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

  /** Проверка до вызова провайдера/эмбеддинга; после исчерпания вызов не делается. */
  async assertDailyBudget(message = 'Превышен суточный лимит AI-бюджета (UTC)'): Promise<void> {
    const limit = this.config.get().AI_DAILY_BUDGET_USD;
    if (limit <= 0) throw new BudgetExceededError(message);
    const daily = await this.dailyCostUsd();
    if (daily >= limit) throw new BudgetExceededError(message);
  }

  assertTurnBudget(currentCostUsd: number, limitUsd: number): void {
    if (limitUsd <= 0 || currentCostUsd >= limitUsd) {
      throw new BudgetExceededError('Превышен бюджет turn');
    }
  }
}
