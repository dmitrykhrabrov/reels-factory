import { Injectable } from '@nestjs/common';
import { and, asc, eq, isNull } from 'drizzle-orm';
import { DatabaseService } from '../database/database.service';
import { jobs, queueOutbox, ragIndexOutbox, type JobRow } from '../database/schema';
import { EventsService } from '../events/events.service';
import { withJobMeta } from '../jobs/job-meta';
import { createLogger } from '../observability/logger';
import { QueueService, type QueueStage } from './queue.service';

/**
 * Transactional outbox: job.created + outbox-строка + событие пишутся одной
 * транзакцией. Диспетчер доставляет outbox-строку в pg-boss и только после
 * успешной отправки помечает её dispatched_at (at-least-once). Повторная
 * доставка безопасна: worker идемпотентен по job_id + stage.
 */
@Injectable()
export class OutboxService {
  private readonly log = createLogger('outbox');

  constructor(
    private readonly database: DatabaseService,
    private readonly queue: QueueService,
    private readonly events: EventsService,
  ) {}

  async enqueueForJob(job: JobRow, stage: QueueStage): Promise<void> {
    await this.database.db.insert(queueOutbox).values({
      jobId: job.id,
      stage,
      traceId: job.traceId,
      payload: { jobId: job.id, traceId: job.traceId, stage },
    });
  }

  /** Возвращает число обработанных outbox-строк. */
  async dispatchPending(limit = 20): Promise<number> {
    if (!this.queue.isStarted()) {
      try {
        await this.queue.start();
      } catch {
        return 0;
      }
    }
    const candidates = await this.database.db
      .select({ id: queueOutbox.id })
      .from(queueOutbox)
      .where(isNull(queueOutbox.dispatchedAt))
      .orderBy(asc(queueOutbox.id))
      .limit(limit);

    let processed = 0;
    for (const candidate of candidates) {
      let sent = false;
      try {
        await this.database.db.transaction(async (tx) => {
          const rows = await tx
            .select()
            .from(queueOutbox)
            .where(and(eq(queueOutbox.id, candidate.id), isNull(queueOutbox.dispatchedAt)))
            .for('update', { skipLocked: true });
          const row = rows[0];
          if (!row) return;

          // Блокируем job на время отправки: worker не сможет начать обработку,
          // пока событие job.enqueued не зафиксировано (порядок событий стабилен).
          const jobRows = await tx.select().from(jobs).where(eq(jobs.id, row.jobId)).for('update');
          const job = jobRows[0];

          // Отправляем до фиксации: при падении между send и commit будет повторная
          // доставка, а не потеря. Worker идемпотентен.
          await this.queue.sendStage(row.jobId, row.stage as QueueStage, row.traceId);

          await tx
            .update(queueOutbox)
            .set({ dispatchedAt: new Date(), attempts: row.attempts + 1 })
            .where(eq(queueOutbox.id, row.id));

          if (job) {
            await this.events.append(tx, {
              jobId: job.id,
              traceId: job.traceId,
              event: 'job.enqueued',
              stage: row.stage,
              status: job.status,
              model: job.model,
              payload: withJobMeta(job, { stage: row.stage }),
            });
          }
          sent = true;
        });
      } catch (error) {
        const code = error && typeof error === 'object' && 'code' in error ? String((error as { code: unknown }).code) : 'ERR';
        this.log.warn({ code, outboxId: candidate.id }, 'outbox dispatch failed; will retry');
      }
      if (sent) processed += 1;
    }
    return processed;
  }

  /**
   * S2: доставка RAG-задач индексации из rag_index_outbox в pg-boss.
   * At-least-once; worker идемпотентен по (document_id, version, chunk_index).
   */
  async dispatchRagPending(limit = 20): Promise<number> {
    if (!this.queue.isStarted()) {
      try {
        await this.queue.start();
      } catch {
        return 0;
      }
    }
    const candidates = await this.database.db
      .select({ id: ragIndexOutbox.id })
      .from(ragIndexOutbox)
      .where(isNull(ragIndexOutbox.dispatchedAt))
      .orderBy(asc(ragIndexOutbox.id))
      .limit(limit);
    let processed = 0;
    for (const candidate of candidates) {
      let sent = false;
      try {
        await this.database.db.transaction(async (tx) => {
          const rows = await tx
            .select()
            .from(ragIndexOutbox)
            .where(and(eq(ragIndexOutbox.id, candidate.id), isNull(ragIndexOutbox.dispatchedAt)))
            .for('update', { skipLocked: true });
          const row = rows[0];
          if (!row) return;
          // Отправляем до фиксации: при падении будет повторная доставка, не потеря.
          await this.queue.sendRagTask({
            documentId: row.documentId,
            versionId: row.versionId,
            version: row.version,
            traceId: row.traceId,
            kind: row.kind,
          });
          await tx
            .update(ragIndexOutbox)
            .set({ dispatchedAt: new Date(), attempts: row.attempts + 1 })
            .where(eq(ragIndexOutbox.id, row.id));
          sent = true;
        });
      } catch (error) {
        const code = error && typeof error === 'object' && 'code' in error ? String((error as { code: unknown }).code) : 'ERR';
        this.log.warn({ code, ragOutboxId: candidate.id }, 'rag outbox dispatch failed; will retry');
      }
      if (sent) processed += 1;
    }
    return processed;
  }
}
