import { Injectable } from '@nestjs/common';
import { and, eq, gte, inArray, lt } from 'drizzle-orm';
import type { AssistantMetrics, RagMetrics } from '@reels/contracts';
import { DatabaseService } from '../database/database.service';
import {
  assistantMessages,
  assistantPendingActions,
  assistantToolCalls,
  assistantTurns,
  jobEvents,
  jobSelections,
  jobs,
  ragChatTurns,
  ragDocumentEvents,
} from '../database/schema';
import { ValidationError } from '../common/errors';
import type { MetricsResponseDto, MetricsQueryDto } from '../jobs/dto/job.dto';
import { computeMetrics, type MetricsJobInput } from './metrics.calculator';
import { computeAssistantMetrics, computeRagMetrics } from './metrics-s2.calculator';

const WINDOW_DEFAULT_MS = 24 * 60 * 60 * 1000;

@Injectable()
export class MetricsService {
  constructor(private readonly database: DatabaseService) {}

  async getMetrics(profileId: string, query: MetricsQueryDto): Promise<MetricsResponseDto> {
    const to = query.to ? new Date(query.to) : new Date();
    const from = query.from ? new Date(query.from) : new Date(to.getTime() - WINDOW_DEFAULT_MS);
    if (Number.isNaN(from.getTime()) || Number.isNaN(to.getTime())) {
      throw new ValidationError('Некорректное окно from/to');
    }
    if (from.getTime() >= to.getTime()) {
      throw new ValidationError('Начало окна from должно быть раньше to');
    }

    const jobRows = await this.database.db
      .select({
        id: jobs.id,
        status: jobs.status,
        createdAt: jobs.createdAt,
        finishedAt: jobs.finishedAt,
        awaitingSelectionAt: jobs.awaitingSelectionAt,
        costUsd: jobs.costUsd,
      })
      .from(jobs)
      .where(and(eq(jobs.profileId, profileId), gte(jobs.createdAt, from), lt(jobs.createdAt, to)));

    const ids = jobRows.map((j) => j.id);
    const eventRows =
      ids.length > 0
        ? await this.database.db
            .select({
              jobId: jobEvents.jobId,
              event: jobEvents.event,
              latencyMs: jobEvents.latencyMs,
              queueWaitMs: jobEvents.queueWaitMs,
            })
            .from(jobEvents)
            .where(inArray(jobEvents.jobId, ids))
        : [];
    const selectionRows =
      ids.length > 0
        ? await this.database.db
            .select({ jobId: jobSelections.jobId, createdAt: jobSelections.createdAt })
            .from(jobSelections)
            .where(inArray(jobSelections.jobId, ids))
        : [];

    const eventsByJob = new Map<string, MetricsJobInput['events']>();
    for (const e of eventRows) {
      if (!e.jobId) continue;
      const list = eventsByJob.get(e.jobId) ?? [];
      list.push({ event: e.event, latencyMs: e.latencyMs, queueWaitMs: e.queueWaitMs });
      eventsByJob.set(e.jobId, list);
    }
    const selectionByJob = new Map(selectionRows.map((s) => [s.jobId, s.createdAt]));

    const inputs: MetricsJobInput[] = jobRows.map((job) => ({
      id: job.id,
      status: job.status,
      createdAt: job.createdAt,
      finishedAt: job.finishedAt,
      awaitingSelectionAt: job.awaitingSelectionAt,
      selectionCreatedAt: selectionByJob.get(job.id) ?? null,
      costUsd: job.costUsd,
      events: eventsByJob.get(job.id) ?? [],
    }));

    const base = computeMetrics(inputs, { from, to });
    const assistant = await this.computeAssistantMetrics(profileId, from, to);
    const rag = await this.computeRagMetrics(profileId, from, to);
    return { ...base, assistant, rag };
  }

  private async computeAssistantMetrics(profileId: string, from: Date, to: Date): Promise<AssistantMetrics> {
    const turnRows = await this.database.db
      .select({
        id: assistantTurns.id,
        status: assistantTurns.status,
        errorCode: assistantTurns.errorCode,
        steps: assistantTurns.steps,
        latencyMs: assistantTurns.latencyMs,
        llmCostUsd: assistantTurns.llmCostUsd,
        embeddingCostUsd: assistantTurns.embeddingCostUsd,
        promptTokens: assistantTurns.promptTokens,
        completionTokens: assistantTurns.completionTokens,
      })
      .from(assistantTurns)
      .where(and(eq(assistantTurns.profileId, profileId), gte(assistantTurns.createdAt, from), lt(assistantTurns.createdAt, to)));
    const turnIds = turnRows.map((t) => t.id);

    const clarificationCounts = new Map<string, number>();
    const toolCalls: Array<{ status: string }> = [];
    if (turnIds.length > 0) {
      const clarRows = await this.database.db
        .select({ turnId: assistantMessages.turnId })
        .from(assistantMessages)
        .where(and(inArray(assistantMessages.turnId, turnIds), eq(assistantMessages.needsClarification, true)));
      for (const row of clarRows) {
        clarificationCounts.set(row.turnId, (clarificationCounts.get(row.turnId) ?? 0) + 1);
      }
      const toolRows = await this.database.db
        .select({ status: assistantToolCalls.status })
        .from(assistantToolCalls)
        .where(inArray(assistantToolCalls.turnId, turnIds));
      toolCalls.push(...toolRows);
    }
    const pendingRows = await this.database.db
      .select({ status: assistantPendingActions.status })
      .from(assistantPendingActions)
      .where(
        and(
          eq(assistantPendingActions.profileId, profileId),
          gte(assistantPendingActions.createdAt, from),
          lt(assistantPendingActions.createdAt, to),
        ),
      );
    return computeAssistantMetrics({
      turns: turnRows.map((t) => ({
        status: t.status,
        errorCode: t.errorCode,
        steps: t.steps,
        latencyMs: t.latencyMs,
        llmCostUsd: t.llmCostUsd,
        embeddingCostUsd: t.embeddingCostUsd,
        promptTokens: t.promptTokens,
        completionTokens: t.completionTokens,
        clarifications: clarificationCounts.get(t.id) ?? 0,
      })),
      toolCalls,
      pending: pendingRows,
    });
  }

  private async computeRagMetrics(profileId: string, from: Date, to: Date): Promise<RagMetrics> {
    const events = await this.database.db
      .select({
        event: ragDocumentEvents.event,
        latencyMs: ragDocumentEvents.latencyMs,
        embeddingTokens: ragDocumentEvents.embeddingTokens,
        costUsd: ragDocumentEvents.costUsd,
      })
      .from(ragDocumentEvents)
      .where(
        and(
          eq(ragDocumentEvents.profileId, profileId),
          gte(ragDocumentEvents.createdAt, from),
          lt(ragDocumentEvents.createdAt, to),
        ),
      );
    const turns = await this.database.db
      .select({ found: ragChatTurns.found })
      .from(ragChatTurns)
      .where(and(eq(ragChatTurns.profileId, profileId), gte(ragChatTurns.createdAt, from), lt(ragChatTurns.createdAt, to)));
    return computeRagMetrics({ events, turns });
  }
}
