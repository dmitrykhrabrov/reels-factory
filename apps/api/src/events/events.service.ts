import { Injectable } from '@nestjs/common';
import { asc, eq } from 'drizzle-orm';
import type { Database, Tx } from '../database/database.service';
import { DatabaseService } from '../database/database.service';
import { jobEvents, type JobEventInsert, type JobEventRow } from '../database/schema';
import type { JobEventDto } from '../jobs/dto/job.dto';
import { PrometheusService } from '../metrics/prometheus.service';

export type EventExecutor = Database | Tx;

@Injectable()
export class EventsService {
  constructor(
    private readonly database: DatabaseService,
    private readonly prometheus: PrometheusService,
  ) {}

  /** Событие пишется в той же транзакции, что и изменение job/очереди. */
  async append(executor: EventExecutor, data: JobEventInsert): Promise<void> {
    await executor.insert(jobEvents).values(data);
    // S3: per-request Prometheus-метрики из существующих событий (без второго источника).
    this.prometheus.recordJobEvent({
      event: data.event,
      stage: data.stage ?? null,
      status: data.status ?? null,
      errorCode: data.errorCode ?? null,
      model: data.model ?? null,
      promptTokens: data.promptTokens ?? null,
      completionTokens: data.completionTokens ?? null,
      costUsd: data.costUsd ?? null,
      latencyMs: data.latencyMs ?? null,
      payload: (data.payload as Record<string, unknown> | null) ?? null,
    });
  }

  async listForJob(jobId: string): Promise<JobEventDto[]> {
    const rows = await this.database.db
      .select()
      .from(jobEvents)
      .where(eq(jobEvents.jobId, jobId))
      .orderBy(asc(jobEvents.id));
    return rows.map((row) => this.toDto(row));
  }

  toDto(row: JobEventRow): JobEventDto {
    return {
      id: row.id,
      trace_id: row.traceId,
      job_id: row.jobId,
      event: row.event,
      stage: row.stage,
      attempt: row.attempt,
      status: row.status,
      error_code: row.errorCode,
      model: row.model,
      prompt_tokens: row.promptTokens,
      completion_tokens: row.completionTokens,
      cost_usd: row.costUsd,
      latency_ms: row.latencyMs,
      queue_wait_ms: row.queueWaitMs,
      payload: row.payload,
      created_at: row.createdAt.toISOString(),
    };
  }
}
