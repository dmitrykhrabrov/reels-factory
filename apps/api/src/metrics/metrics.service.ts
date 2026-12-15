import { Injectable } from '@nestjs/common';
import { and, eq, gte, inArray, lt } from 'drizzle-orm';
import { DatabaseService } from '../database/database.service';
import { jobEvents, jobSelections, jobs } from '../database/schema';
import { ValidationError } from '../common/errors';
import type { MetricsResponseDto, MetricsQueryDto } from '../jobs/dto/job.dto';
import { computeMetrics, type MetricsJobInput } from './metrics.calculator';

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

    return computeMetrics(inputs, { from, to });
  }
}
