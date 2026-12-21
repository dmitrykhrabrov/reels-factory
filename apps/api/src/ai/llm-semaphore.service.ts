import { Injectable } from '@nestjs/common';
import { AppConfigService } from '../config';

/** Ошибка ожидания семафора до дедлайна (FR-D34-32): очередь LLM-вызовов API занята. */
export class AiSemaphoreBusyError extends Error {
  readonly code = 'AI_SEMAPHORE_BUSY';
  constructor(message = 'AI-очередь занята') {
    super(message);
    this.name = 'AiSemaphoreBusyError';
  }
}

interface Waiter {
  resolve: () => void;
  reject: (error: Error) => void;
  timer?: NodeJS.Timeout;
}

/**
 * Day 34 (FR-D34-32): in-process семафор одновременных LLM-вызовов в процессе
 * API (assistant chat, style-profile preview). AI_CONCURRENCY=0 — выключен.
 * Ожидание ограничено дедлайном запроса: не дождался — AiSemaphoreBusyError.
 * Worker не использует семафор (там WORKER_CONCURRENCY).
 */
@Injectable()
export class LlmSemaphoreService {
  private inFlight = 0;
  private readonly waiters: Waiter[] = [];
  private waitObserver: ((waitMs: number) => void) | null = null;
  private inFlightObserver: ((value: number) => void) | null = null;

  constructor(private readonly config: AppConfigService) {}

  /** Метрика gauge in-flight (подключается MetricsModule, без циклической зависимости). */
  setInFlightObserver(observer: (value: number) => void): void {
    this.inFlightObserver = observer;
    observer(this.inFlight);
  }

  setWaitObserver(observer: (waitMs: number) => void): void {
    this.waitObserver = observer;
  }

  limit(): number {
    return this.config.get().AI_CONCURRENCY;
  }

  currentInFlight(): number {
    return this.inFlight;
  }

  /**
   * Захватывает слот LLM-вызова до дедлайна (мс от «сейчас»). Возвращает
   * функцию release. При limit=0 — без ограничения.
   */
  async acquire(deadlineMs: number): Promise<() => void> {
    const limit = this.limit();
    if (limit <= 0) return () => undefined;
    if (this.inFlight < limit) {
      this.setInFlight(this.inFlight + 1);
      return this.releaseFn();
    }
    if (!Number.isFinite(deadlineMs) || deadlineMs <= 0) {
      throw new AiSemaphoreBusyError();
    }
    const waitStarted = Date.now();
    await new Promise<void>((resolve, reject) => {
      const waiter: Waiter = { resolve, reject };
      waiter.timer = setTimeout(() => {
        const index = this.waiters.indexOf(waiter);
        if (index >= 0) this.waiters.splice(index, 1);
        reject(new AiSemaphoreBusyError());
      }, deadlineMs);
      waiter.timer.unref?.();
      this.waiters.push(waiter);
    });
    this.waitObserver?.((Date.now() - waitStarted) / 1000);
    return this.releaseFn();
  }

  private setInFlight(value: number): void {
    this.inFlight = value;
    this.inFlightObserver?.(value);
  }

  private releaseFn(): () => void {
    let released = false;
    return () => {
      if (released) return;
      released = true;
      this.setInFlight(Math.max(0, this.inFlight - 1));
      const next = this.waiters.shift();
      if (next) {
        if (next.timer) clearTimeout(next.timer);
        this.setInFlight(this.inFlight + 1);
        next.resolve();
      }
    };
  }
}
