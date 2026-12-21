import { Injectable } from '@nestjs/common';
import { and, eq, lt } from 'drizzle-orm';
import { AppConfigService } from '../config';
import { DatabaseService } from '../database/database.service';
import { jobSelections, jobs, queueOutbox, workerHeartbeats } from '../database/schema';
import { EventsService } from '../events/events.service';
import { JobPipelineService } from '../jobs/job.pipeline';
import { withJobMeta } from '../jobs/job-meta';
import { QueueService } from '../queue/queue.service';
import { RagIndexService } from '../rag/rag-index.service';
import { AssistantPendingService } from '../assistant/assistant-pending.service';
import { RenderService } from '../media/render.service';
import { LlmCacheService } from '../ai/llm-cache.service';
import { createLogger } from '../observability/logger';

/** Day 34 (FR-D34-30): понятное сообщение терминального AI_QUEUE_TIMEOUT. */
const QUEUE_TIMEOUT_MESSAGE = 'AI-очередь перегружена: задача не дождалась обработки';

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
  private pendingTimer?: NodeJS.Timeout;
  private renderTimer?: NodeJS.Timeout;
  private sweeping = false;
  private readonly log = createLogger('worker');

  constructor(
    private readonly config: AppConfigService,
    private readonly database: DatabaseService,
    private readonly queue: QueueService,
    private readonly pipeline: JobPipelineService,
    private readonly events: EventsService,
    private readonly ragIndex: RagIndexService,
    private readonly assistantPending: AssistantPendingService,
    private readonly render: RenderService,
    private readonly llmCache: LlmCacheService,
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
    await this.queue.workRag((data) => this.ragIndex.processTask(data));
    await this.queue.workRender((data) => this.render.processQueueTask(data));
    await this.humanHeartbeat('start');
    // После рестарта job в processing не должен висеть: возвращаем в очередь сразу.
    await this.recoverProcessing('worker_restart', null);
    // S3: восстановить зависшие/потерянные рендеры после рестарта.
    await this.render.sweepStaleRuns(true).catch(() => undefined);
    // S2-amendment: дозаполнить e5-эмбеддинги существующих RAG-документов
    // (chunk_id/текст/страницы не меняются). Ошибки не блокируют worker.
    void this.ragIndex.reindexExistingEmbeddings(500).catch(() => undefined);
    this.heartbeatTimer = setInterval(() => {
      void this.humanHeartbeat('periodic').catch(() => undefined);
    }, c.WORKER_HEARTBEAT_MS);
    this.heartbeatTimer.unref?.();
    this.sweepTimer = setInterval(() => {
      void this.sweep().catch(() => undefined);
    }, c.WORKER_SWEEP_INTERVAL_MS);
    this.sweepTimer.unref?.();
    // TZ §2.4: периодический sweeper истечения pending actions.
    await this.assistantPending.expireDuePending().catch(() => undefined);
    this.pendingTimer = setInterval(() => {
      void this.assistantPending.expireDuePending().catch(() => undefined);
    }, c.PENDING_ACTION_SWEEP_INTERVAL_MS);
    this.pendingTimer.unref?.();
    this.renderTimer = setInterval(() => {
      void this.render.sweepStaleRuns().catch(() => undefined);
    }, c.RENDER_SWEEP_INTERVAL_MS);
    this.renderTimer.unref?.();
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
      await this.ragIndex.recoverStaleIndexing();
      // Day 34 (FR-D34-30): queued-job дольше AI_QUEUE_WAIT_TIMEOUT_MS → failed AI_QUEUE_TIMEOUT.
      await this.failQueueTimedOutJobs();
      // Day 34 (FR-D34-10/§2.10): purge истёкших записей кэша ответов LLM.
      await this.llmCache.purgeExpired();
      // Retention событий TZ §8: 30 дней (полные сообщения/чанки остаются в защищённой БД).
      await this.database.pool.query("DELETE FROM job_events WHERE created_at < now() - interval '30 days'");
      await this.database.pool.query(
        "DELETE FROM rag_document_events WHERE created_at < now() - interval '30 days'",
      );
    } finally {
      this.sweeping = false;
    }
  }

  /**
   * Day 34 (FR-D34-30/34/35): job в queued дольше AI_QUEUE_WAIT_TIMEOUT_MS →
   * failed с error_code='AI_QUEUE_TIMEOUT' (терминальный; повтор/очередь не
   * переставляют). awaiting_* и processing не затрагиваются. Идемпотентно:
   * блокировка строки и повторная проверка статуса — гонка с claim безопасна.
   */
  private async failQueueTimedOutJobs(): Promise<number> {
    const c = this.config.get();
    const timeoutMs = c.AI_QUEUE_WAIT_TIMEOUT_MS;
    if (timeoutMs <= 0) return 0;
    const cutoff = new Date(Date.now() - timeoutMs);
    const candidates = await this.database.db
      .select({ id: jobs.id })
      .from(jobs)
      .where(and(eq(jobs.status, 'queued'), lt(jobs.queuedAt, cutoff)));
    let failed = 0;
    for (const candidate of candidates) {
      await this.database.db.transaction(async (tx) => {
        const rows = await tx.select().from(jobs).where(eq(jobs.id, candidate.id)).for('update', { skipLocked: true });
        const job = rows[0];
        // Гонка с claim: если job уже processing/failed — no-op.
        if (!job || job.status !== 'queued') return;
        if (job.queuedAt.getTime() >= cutoff.getTime()) return;
        const now = new Date();
        const queueWaitMs = Math.max(0, now.getTime() - job.queuedAt.getTime());
        const stage = job.selectedScriptVariantId ? 'select' : 'idea';
        const details = { stage, queue_wait_ms: queueWaitMs, timeout_ms: timeoutMs };
        await tx
          .update(jobs)
          .set({
            status: 'failed',
            errorCode: 'AI_QUEUE_TIMEOUT',
            errorMessage: QUEUE_TIMEOUT_MESSAGE,
            errorDetails: details,
            finishedAt: now,
            updatedAt: now,
          })
          .where(and(eq(jobs.id, job.id), eq(jobs.status, 'queued')));
        await this.events.append(tx, {
          jobId: job.id,
          traceId: job.traceId,
          event: 'job.status_changed',
          stage,
          status: 'failed',
          model: job.model,
          payload: withJobMeta(job, { from: 'queued', to: 'failed', error_code: 'AI_QUEUE_TIMEOUT' }),
        });
        await this.events.append(tx, {
          jobId: job.id,
          traceId: job.traceId,
          event: 'job.failed',
          stage,
          status: 'failed',
          errorCode: 'AI_QUEUE_TIMEOUT',
          model: job.model,
          payload: withJobMeta(job, { code: 'AI_QUEUE_TIMEOUT', message: QUEUE_TIMEOUT_MESSAGE, details }),
        });
        await this.events.append(tx, {
          jobId: job.id,
          traceId: job.traceId,
          event: 'ai.queue_timeout',
          stage,
          status: 'failed',
          errorCode: 'AI_QUEUE_TIMEOUT',
          model: job.model,
          queueWaitMs,
          payload: withJobMeta(job, { stage, queue_wait_ms: queueWaitMs, timeout_ms: timeoutMs }),
        });
        failed += 1;
        this.log.warn({ jobId: job.id, queueWaitMs, timeoutMs }, 'queued job timed out (AI_QUEUE_TIMEOUT)');
      });
    }
    return failed;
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
    if (this.pendingTimer) clearInterval(this.pendingTimer);
    if (this.renderTimer) clearInterval(this.renderTimer);
    this.heartbeatTimer = undefined;
    this.sweepTimer = undefined;
    this.pendingTimer = undefined;
    this.renderTimer = undefined;
    this.started = false;
  }
}
