import { Injectable, OnApplicationShutdown } from '@nestjs/common';
import PgBoss from 'pg-boss';
import { AppConfigService } from '../config';
import { createLogger } from '../observability/logger';

export type QueueStage = 'idea' | 'select';

export interface QueueJobData {
  jobId: string;
  traceId: string;
  stage: QueueStage;
}

export interface RagQueueTask {
  documentId: string;
  versionId: string;
  version: string;
  traceId: string;
  kind: string;
}

export interface RenderQueueTask {
  draftVersionId: string;
  traceId: string;
}

type QueueHandler = (data: QueueJobData) => Promise<void>;
type RagQueueHandler = (data: RagQueueTask) => Promise<void>;
type RenderQueueHandler = (data: RenderQueueTask) => Promise<void>;

/**
 * Обёртка pg-boss. Очередь в PostgreSQL, без Redis.
 * API и worker используют один backend-код; worker регистрирует обработчик через work().
 * Применение pg-boss: очередь и job не участвуют в одной транзакции приложения,
 * поэтому постановка идёт через transactional outbox (см. OutboxService).
 */
@Injectable()
export class QueueService implements OnApplicationShutdown {
  private boss?: PgBoss;
  private startPromise?: Promise<void>;
  private readonly log = createLogger('queue');

  constructor(private readonly config: AppConfigService) {}

  async start(): Promise<void> {
    if (this.boss) return;
    if (!this.startPromise) {
      this.startPromise = this.startInternal().catch((error: unknown) => {
        this.startPromise = undefined;
        throw error;
      });
    }
    await this.startPromise;
  }

  private async startInternal(): Promise<void> {
    const c = this.config.get();
    const boss = new PgBoss({
      connectionString: c.DATABASE_URL,
      schema: c.PG_BOSS_SCHEMA,
      application_name: 'reels-factory-queue',
      max: 4,
      retryLimit: 2,
      retryDelay: 5,
      retryBackoff: true,
      expireInSeconds: 120,
      schedule: false,
    });
    // Не логируем детали ошибки БД: в них может быть строка подключения.
    boss.on('error', (error: unknown) => {
      const code = error && typeof error === 'object' && 'code' in error ? String((error as { code: unknown }).code) : 'ERR';
      this.log.warn({ code }, 'pg-boss error');
    });
    await boss.start();
    const existing = await boss.getQueue(c.JOBS_QUEUE_NAME);
    if (!existing) {
      await boss.createQueue(c.JOBS_QUEUE_NAME);
    }
    const existingRag = await boss.getQueue(c.RAG_QUEUE_NAME);
    if (!existingRag) {
      await boss.createQueue(c.RAG_QUEUE_NAME);
    }
    const existingRender = await boss.getQueue(c.RENDER_QUEUE_NAME);
    if (!existingRender) {
      await boss.createQueue(c.RENDER_QUEUE_NAME);
    }
    this.boss = boss;
  }

  isStarted(): boolean {
    return this.boss !== undefined;
  }

  async sendStage(jobId: string, stage: QueueStage, traceId: string): Promise<void> {
    await this.start();
    const c = this.config.get();
    const data: QueueJobData = { jobId, traceId, stage };
    await this.boss!.send(c.JOBS_QUEUE_NAME, data, {
      singletonKey: `${jobId}:${stage}`,
    });
  }

  /** S2: постановка задачи индексации RAG в отдельную pg-boss очередь. */
  async sendRagTask(task: RagQueueTask): Promise<void> {
    await this.start();
    const c = this.config.get();
    await this.boss!.send(c.RAG_QUEUE_NAME, task, {
      singletonKey: `${task.versionId}:${task.version}`,
    });
  }

  /** S3: постановка рендера в отдельную очередь reels-render (один рендер одновременно). */
  async sendRenderTask(task: RenderQueueTask): Promise<void> {
    await this.start();
    const c = this.config.get();
    await this.boss!.send(c.RENDER_QUEUE_NAME, task, {
      singletonKey: `${task.draftVersionId}`,
    });
  }

  async workRender(handler: RenderQueueHandler): Promise<void> {
    await this.start();
    const c = this.config.get();
    await this.boss!.work<RenderQueueTask>(
      c.RENDER_QUEUE_NAME,
      { batchSize: c.RENDER_CONCURRENCY, pollingIntervalSeconds: 1 },
      async (jobs) => {
        for (const job of jobs) await handler(job.data);
      },
    );
  }

  async workRag(handler: RagQueueHandler): Promise<void> {
    await this.start();
    const c = this.config.get();
    await this.boss!.work<RagQueueTask>(
      c.RAG_QUEUE_NAME,
      { batchSize: c.WORKER_CONCURRENCY, pollingIntervalSeconds: 1 },
      async (jobs) => {
        const data = jobs.map((job) => job.data);
        for (const d of data) await handler(d);
      },
    );
  }

  async work(handler: QueueHandler): Promise<void> {
    await this.start();
    const c = this.config.get();
    await this.boss!.work<QueueJobData>(
      c.JOBS_QUEUE_NAME,
      { batchSize: c.WORKER_CONCURRENCY, pollingIntervalSeconds: 1 },
      async (jobs) => {
        const data = jobs.map((job) => job.data);
        if (c.WORKER_CONCURRENCY > 1) {
          await Promise.all(data.map((d) => handler(d)));
        } else {
          for (const d of data) await handler(d);
        }
      },
    );
  }

  async onApplicationShutdown(): Promise<void> {
    if (this.boss) {
      try {
        await this.boss.stop();
      } catch {
        // ignore shutdown errors
      }
      this.boss = undefined;
      this.startPromise = undefined;
    }
  }
}
