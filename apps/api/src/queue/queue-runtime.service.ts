import { Injectable, OnApplicationBootstrap, OnApplicationShutdown } from '@nestjs/common';
import { AppConfigService } from '../config';
import { createLogger } from '../observability/logger';
import { OutboxService } from './outbox.service';
import { QueueService } from './queue.service';

/**
 * Запускает pg-boss (API и worker) и периодический диспетчер outbox.
 * При недоступной БД не роняет процесс: readiness вернёт 503, а тик повторит запуск.
 */
@Injectable()
export class QueueRuntimeService implements OnApplicationBootstrap, OnApplicationShutdown {
  private timer?: NodeJS.Timeout;
  private ticking = false;
  private readonly log = createLogger('queue-runtime');

  constructor(
    private readonly config: AppConfigService,
    private readonly queue: QueueService,
    private readonly outbox: OutboxService,
  ) {}

  async onApplicationBootstrap(): Promise<void> {
    if (this.config.get().openApiGeneration) return;
    await this.tick();
    this.timer = setInterval(() => {
      void this.tick();
    }, this.config.get().OUTBOX_DISPATCH_INTERVAL_MS);
    this.timer.unref?.();
  }

  async tick(): Promise<void> {
    if (this.ticking) return;
    this.ticking = true;
    try {
      if (!this.queue.isStarted()) {
        await this.queue.start();
      }
      await this.outbox.dispatchPending(20);
      await this.outbox.dispatchRagPending(20);
    } catch (error) {
      const code = error && typeof error === 'object' && 'code' in error ? String((error as { code: unknown }).code) : 'ERR';
      this.log.warn({ code }, 'queue runtime tick failed; readiness will report not ready');
    } finally {
      this.ticking = false;
    }
  }

  onApplicationShutdown(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = undefined;
  }
}
