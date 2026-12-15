import { Injectable } from '@nestjs/common';
import { AppConfigService } from '../config';
import { DatabaseService } from '../database/database.service';
import { workerHeartbeats } from '../database/schema';
import { desc } from 'drizzle-orm';
import type { HealthLiveDto, HealthReadyDto } from './health.dto';

@Injectable()
export class HealthService {
  constructor(
    private readonly config: AppConfigService,
    private readonly database: DatabaseService,
  ) {}

  /** Liveness: без обращений к БД/очереди. */
  live(): HealthLiveDto {
    const c = this.config.get();
    return { status: 'ok', version: c.APP_VERSION, commit: c.APP_COMMIT_SHA };
  }

  /**
   * Readiness: конфигурация, БД, очередь pg-boss, применённые миграции.
   * Worker heartbeat отдаётся информационно (TZ FR-S1-18 требует его наличие,
   * но readiness по TZ проверяет БД/очередь/миграции).
   */
  async ready(): Promise<{ httpStatus: 200 | 503; body: HealthReadyDto }> {
    const c = this.config.get();
    const checks = { config: 'ok' as 'ok' | 'error', database: 'ok' as 'ok' | 'error', migrations: 'ok' as 'ok' | 'error', queue: 'ok' as 'ok' | 'error' };
    const errors: string[] = [];

    if (c.configIssues.length > 0) {
      checks.config = 'error';
      errors.push(...c.configIssues);
    }

    try {
      await this.database.ping();
    } catch {
      checks.database = 'error';
      errors.push('database: недоступна');
    }

    if (checks.database === 'ok') {
      try {
        const result = await this.database.pool.query(
          'SELECT count(*)::int AS count FROM drizzle.__drizzle_migrations',
        );
        const count = Number((result.rows[0] as { count?: unknown } | undefined)?.count ?? 0);
        if (count > 0) checks.migrations = 'ok';
        else {
          checks.migrations = 'error';
          errors.push('migrations: не применены');
        }
      } catch {
        checks.migrations = 'error';
        errors.push('migrations: журнал миграций не найден');
      }

      try {
        const queue = await this.database.pool.query(
          `SELECT 1 FROM "${c.PG_BOSS_SCHEMA}".queue WHERE name = $1 LIMIT 1`,
          [c.JOBS_QUEUE_NAME],
        );
        if (queue.rowCount && queue.rowCount > 0) checks.queue = 'ok';
        else {
          checks.queue = 'error';
          errors.push('queue: очередь pg-boss не создана');
        }
      } catch {
        checks.queue = 'error';
        errors.push('queue: схема pg-boss недоступна');
      }
    }

    let worker: HealthReadyDto['worker'] = {
      last_heartbeat_at: null,
      online: false,
      stale_after_ms: Math.max(60_000, 4 * c.WORKER_HEARTBEAT_MS),
    };
    try {
      const rows = await this.database.db
        .select({ lastSeenAt: workerHeartbeats.lastSeenAt })
        .from(workerHeartbeats)
        .orderBy(desc(workerHeartbeats.lastSeenAt))
        .limit(1);
      const last = rows[0]?.lastSeenAt ?? null;
      worker = {
        last_heartbeat_at: last ? last.toISOString() : null,
        online: last ? Date.now() - last.getTime() <= worker.stale_after_ms : false,
        stale_after_ms: worker.stale_after_ms,
      };
    } catch {
      // heartbeat — информация, не гейт готовности
    }

    const ready = checks.config === 'ok' && checks.database === 'ok' && checks.migrations === 'ok' && checks.queue === 'ok';
    const body: HealthReadyDto = {
      status: ready ? 'ok' : 'error',
      version: c.APP_VERSION,
      commit: c.APP_COMMIT_SHA,
      checks,
      worker,
    };
    if (errors.length > 0) body.errors = errors;
    return { httpStatus: ready ? 200 : 503, body };
  }
}
