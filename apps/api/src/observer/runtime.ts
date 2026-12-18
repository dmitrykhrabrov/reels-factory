import http from 'node:http';
import PgBoss from 'pg-boss';
import { loadObserverConfig, type ObserverConfig } from './observer-config';
import { ObserverMetrics } from './observer-metrics';
import { ObserverService } from './observer.service';
import { createLogger } from '../observability/logger';

const log = createLogger('observer');

function jsonHealth(status: number, body: Record<string, unknown>): { status: number; body: string } {
  return { status, body: JSON.stringify(body) };
}

function matchCronField(field: string, value: number, min: number, max: number): boolean {
  if (field === '*') return true;
  for (const part of field.split(',')) {
    const [range, stepRaw] = part.split('/');
    const step = stepRaw ? Number(stepRaw) : 1;
    if (!Number.isFinite(step) || step <= 0) continue;
    if (range === '*') {
      if ((value - min) % step === 0) return true;
      continue;
    }
    const [startRaw, endRaw] = (range ?? '').split('-');
    const start = Number(startRaw);
    const end = endRaw !== undefined ? Number(endRaw) : start;
    if (!Number.isFinite(start) || !Number.isFinite(end)) continue;
    if (value >= start && value <= end && (value - start) % step === 0) return true;
  }
  void max;
  return false;
}

/** Минимальный matcher 5-польного cron (для fallback без pg-boss). */
export function matchesCron(expression: string, date: Date): boolean {
  const fields = expression.trim().split(/\s+/);
  if (fields.length !== 5) return false;
  const [minute, hour, dom, month, dow] = fields as [string, string, string, string, string];
  return (
    matchCronField(minute, date.getUTCMinutes(), 0, 59) &&
    matchCronField(hour, date.getUTCHours(), 0, 23) &&
    matchCronField(dom, date.getUTCDate(), 1, 31) &&
    matchCronField(month, date.getUTCMonth() + 1, 1, 12) &&
    matchCronField(dow, date.getUTCDay(), 0, 6)
  );
}

export interface ObserverRuntime {
  stop(): Promise<void>;
  service: ObserverService;
  config: ObserverConfig;
}

/**
 * Отдельный сервис observer (не модуль worker): свой entrypoint, узкий конфиг,
 * health/metrics-порты, pg-boss-очередь reels-observer (если задан
 * OBSERVER_DATABASE_URL), расписание отчёта и периодическая оценка алертов.
 */
export async function startObserverRuntime(env: NodeJS.ProcessEnv = process.env): Promise<ObserverRuntime> {
  const config = loadObserverConfig(env);
  const metrics = new ObserverMetrics();
  const service = new ObserverService(config, metrics);
  log.info(
    {
      queue: config.OBSERVER_QUEUE_NAME,
      schedule: config.OBSERVER_SCHEDULE_CRON,
      reportPeriodHours: config.OBSERVER_REPORT_PERIOD_HOURS,
      hasQueueDb: Boolean(config.OBSERVER_DATABASE_URL),
    },
    'observer starting',
  );

  const healthServer = http.createServer((req, res) => {
    const url = (req.url ?? '').split('?')[0];
    if (url === '/health' || url === '/health/live' || url === '/health/ready' || url === '/healthz') {
      const ready = Boolean(config.MONITORING_AGENT_TOKEN && config.OBSERVER_SERVICE_TOKEN);
      const result = jsonHealth(
        ready ? 200 : 503,
        ready
          ? { status: 'ok', service: 'observer' }
          : { status: 'error', service: 'observer', error: 'observer tokens are not configured' },
      );
      res.writeHead(result.status, { 'content-type': 'application/json' });
      res.end(result.body);
      return;
    }
    res.writeHead(404, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ status: 'error', error: 'not_found' }));
  });
  await new Promise<void>((resolve) => healthServer.listen(config.OBSERVER_HEALTH_PORT, '0.0.0.0', resolve));

  const metricsServer = http.createServer((req, res) => {
    const url = (req.url ?? '').split('?')[0];
    if (url === '/metrics') {
      res.writeHead(200, { 'content-type': 'text/plain; version=0.0.4; charset=utf-8' });
      res.end(metrics.render());
      return;
    }
    res.writeHead(404, { 'content-type': 'text/plain' });
    res.end('not found\n');
  });
  await new Promise<void>((resolve) => metricsServer.listen(config.OBSERVER_METRICS_PORT, '0.0.0.0', resolve));

  let boss: PgBoss | undefined;
  const timers: NodeJS.Timeout[] = [];
  let alertBusy = false;
  let reportBusy = false;
  let pendingBusy = false;
  let lastFallbackMinute = '';

  const runReport = async (): Promise<void> => {
    if (reportBusy) return;
    reportBusy = true;
    try {
      await service.runScheduledReport();
    } catch {
      // service сам логирует/аудитит
    } finally {
      reportBusy = false;
    }
  };
  const runAlerts = async (): Promise<void> => {
    if (alertBusy) return;
    alertBusy = true;
    try {
      await service.evaluateAlerts();
    } catch {
      // service сам логирует
    } finally {
      alertBusy = false;
    }
  };
  const runPending = async (): Promise<void> => {
    if (pendingBusy) return;
    pendingBusy = true;
    try {
      await service.processPendingReports();
    } catch {
      // ignore
    } finally {
      pendingBusy = false;
    }
  };

  if (config.OBSERVER_DATABASE_URL) {
    try {
      boss = new PgBoss({
        connectionString: config.OBSERVER_DATABASE_URL,
        schema: env.PG_BOSS_SCHEMA ?? 'pgboss',
        application_name: 'reels-observer',
        max: 2,
        schedule: true,
        retryLimit: 2,
        retryDelay: 5,
        retryBackoff: true,
      });
      boss.on('error', (error: unknown) => {
        const code = error && typeof error === 'object' && 'code' in error ? String((error as { code: unknown }).code) : 'ERR';
        log.warn({ code }, 'observer pg-boss error');
      });
      await boss.start();
      const existing = await boss.getQueue(config.OBSERVER_QUEUE_NAME);
      if (!existing) await boss.createQueue(config.OBSERVER_QUEUE_NAME);
      await boss.work(config.OBSERVER_QUEUE_NAME, { batchSize: 1, pollingIntervalSeconds: 2 }, async () => {
        await runReport();
      });
      try {
        await boss.schedule(config.OBSERVER_QUEUE_NAME, config.OBSERVER_SCHEDULE_CRON, {});
        log.info({ schedule: config.OBSERVER_SCHEDULE_CRON }, 'observer report schedule registered');
      } catch {
        log.warn({ schedule: config.OBSERVER_SCHEDULE_CRON }, 'observer schedule registration failed; using fallback timer');
      }
    } catch (error) {
      log.warn({ error: error instanceof Error ? error.name : 'unknown' }, 'observer pg-boss unavailable; using in-process timers');
      boss = undefined;
    }
  }

  if (!boss) {
    // Fallback: проверяем cron раз в 20 секунд; не более одного запуска в минуту.
    timers.push(
      setInterval(() => {
        const now = new Date();
        const minuteKey = now.toISOString().slice(0, 16);
        if (minuteKey === lastFallbackMinute) return;
        if (matchesCron(config.OBSERVER_SCHEDULE_CRON, now)) {
          lastFallbackMinute = minuteKey;
          void runReport();
        }
      }, 20_000),
    );
  }

  timers.push(
    setInterval(() => {
      void runAlerts();
    }, config.OBSERVER_ALERT_INTERVAL_MS),
  );
  timers.push(
    setInterval(() => {
      void runPending();
    }, config.OBSERVER_PENDING_REPORT_INTERVAL_MS),
  );
  for (const timer of timers) timer.unref?.();

  // Первый тик сразу: недоставленные ручные отчёты и оценка алертов без ожидания минуты.
  void runPending();
  void runAlerts();

  const stop = async (): Promise<void> => {
    for (const timer of timers) clearInterval(timer);
    timers.length = 0;
    if (boss) {
      try {
        await boss.stop();
      } catch {
        // ignore
      }
      boss = undefined;
    }
    await new Promise<void>((resolve) => healthServer.close(() => resolve()));
    await new Promise<void>((resolve) => metricsServer.close(() => resolve()));
  };

  return { stop, service, config };
}
