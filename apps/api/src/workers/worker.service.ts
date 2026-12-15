import { Injectable } from '@nestjs/common';
import { and, eq, lt } from 'drizzle-orm';
import { AppConfigService } from '../config';
import { DatabaseService } from '../database/database.service';
import { jobSelections, jobs, queueOutbox, workerHeartbeats } from '../database/schema';
import { EventsService } from '../events/events.service';
import { JobPipelineService } from '../jobs/job.pipeline';
import { withJobMeta } from '../jobs/job-meta';
import { QueueService } from '../queue/queue.service';
import { createLogger } from '../observability/logger';

/**
 * Worker: pg-boss consumer, heartbeat, восстановление зависших processing.
 * Heartbeat: upsert worker_heartbeats(worker_id, last_seen_at, metadata)
 * при старте и каждые WORKER_HEARTBEAT_MS.
 */
@Injectable()
export class WorkerService {
  private started = false;
  private heartbeatTimer?: NodeJS.Timeout;
  private sweepTimer?: NodeJS.Timeout;
  private sweeping = false;
  private readonly log = createLogger('worker');

  constructor(
    private readonly config: AppConfigService,
    private readonly database: DatabaseService,
    private readonly queue: QueueService,
    private readonly pipeline: JobPipelineService,
    private readonly events: EventsService,
  ) {}

  async start(): Promise<void> {
    if (this.started) return;
    const c = this.config.get();
    const fatal = this.config.fatalIssues();
    if (fatal.length > 0) {
      throw new Error(`Worker не может стартовать: ${fatal.join('; ')}`);
    }
    this.started = true;
    await this.queue.start();
    await this.queue.work((data) => this.pipeline.processQueueMessage(data));
    await this.humanHeartbeat('start');
    // После рестарта job в processing не должен висеть: возвращаем в очередь сразу.
    await this.recoverProcessing('worker_restart', null);
    this.heartbeatTimer = setInterval(() => {
      void this.humanHeartbeat('periodic').catch(() => undefined);
    }, c.WORKER_HEARTBEAT_MS);
    this.sweepTimer = setInterval(() => {
      void this.sweep().catch(() => undefined);
    }, c.WORKER_SWEEP_INTERVAL_MS);
    this.log.info(
      { workerId: c.workerId, queue: c.JOBS_QUEUE_NAME, heartbeatMs: c.WORKER_HEARTBEAT_MS, leaseMs: c.WORKER_LEASE_MS },
      'worker started',
    );
  }

  /** Upsert heartbeat: имя метода не должно совпадать с полем heartbeat. */
  private async humanHeartbeat(reason: 'start' | 'periodic'): Promise<void> {
    const c = this.config.get();
    const now = new Date();
    await this.database.db
      .insert(workerHeartbeats)
      .values({
        workerId: c.workerId,
        lastSeenAt: now,
        metadata: { version: c.APP_VERSION, commit: c.APP_COMMIT_SHA, reason },
      })
      .onConflictDoUpdate({
        target: workerHeartbeats.workerId,
        set: {
          lastSeenAt: now,
          metadata: { version: c.APP_VERSION, commit: c.APP_COMMIT_SHA, reason },
        },
      });
  }

  private async sweep(): Promise<void> {
    if (this.sweeping) return;
    this.sweeping = true;
    try {
      const cutoff = new Date(Date.now() - this.config.get().WORKER_LEASE_MS);
      await this.recoverProcessing('lease_expired', cutoff);
    } finally {
      this.sweeping = false;
    }
  }

  /**
   * Находит job в processing и возвращает их в queued с новой outbox-строкой.
   * cutoff = null — при старте worker (все processing считаются осиротевшими).
   */
  private async recoverProcessing(reason: string, cutoff: Date | null): Promise<void> {
    const conditions = [eq(jobs.status, 'processing')];
    if (cutoff) conditions.push(lt(jobs.updatedAt, cutoff));
    const stale = await this.database.db
      .select({ id: jobs.id })
      .from(jobs)
      .where(and(...conditions));
    for (const candidate of stale) {
      await this.database.db.transaction(async (tx) => {
        const rows = await tx.select().from(jobs).where(eq(jobs.id, candidate.id)).for('update');
        const job = rows[0];
        if (!job || job.status !== 'processing') return;
        if (cutoff && job.updatedAt.getTime() >= cutoff.getTime()) return;
        const selection = await tx
          .select({ id: jobSelections.id })
          .from(jobSelections)
          .where(eq(jobSelections.jobId, job.id))
          .limit(1);
        const stage = selection[0] ? 'select' : 'idea';
        const now = new Date();
        await tx
          .update(jobs)
          .set({ status: 'queued', queuedAt: now, updatedAt: now })
          .where(and(eq(jobs.id, job.id), eq(jobs.status, 'processing')));
        await tx.insert(queueOutbox).values({
          jobId: job.id,
          stage,
          traceId: job.traceId,
          payload: { jobId: job.id, traceId: job.traceId, stage },
        });
        await this.events.append(tx, {
          jobId: job.id,
          traceId: job.traceId,
          event: 'job.status_changed',
          stage,
          status: 'queued',
          model: job.model,
          payload: withJobMeta(job, { from: 'processing', to: 'queued', reason }),
        });
        this.log.warn({ jobId: job.id, reason, stage }, 'stale job returned to queue');
      });
    }
  }

  stop(): void {
    if (this.heartbeatTimer) clearInterval(this.heartbeatTimer);
    if (this.sweepTimer) clearInterval(this.sweepTimer);
    this.heartbeatTimer = undefined;
    this.sweepTimer = undefined;
    this.started = false;
  }
}
