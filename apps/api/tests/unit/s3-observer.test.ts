import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { ObserverService } from '../../src/observer/observer.service';
import { ObserverMetrics } from '../../src/observer/observer-metrics';
import { loadObserverConfig, type ObserverConfig } from '../../src/observer/observer-config';
import { matchesCron } from '../../src/observer/runtime';
import { sendTelegramMessage, TelegramUnavailableError } from '../../src/observer/telegram.client';

function config(overrides: Partial<ObserverConfig> = {}): ObserverConfig {
  return {
    NODE_ENV: 'test',
    LOG_LEVEL: 'silent',
    OBSERVER_DATABASE_URL: undefined,
    MONITORING_API_URL: 'http://api.test',
    OBSERVER_AUDIT_API_URL: 'http://api.test',
    MONITORING_AGENT_TOKEN: 'agent-token',
    OBSERVER_SERVICE_TOKEN: 'observer-token',
    MONITORING_AGENT_PROFILE_ID: undefined,
    OBSERVER_QUEUE_NAME: 'reels-observer',
    OBSERVER_SCHEDULE_CRON: '0 9 * * *',
    OBSERVER_REPORT_PERIOD_HOURS: 24,
    OBSERVER_HEALTH_PORT: 3003,
    OBSERVER_METRICS_PORT: 9465,
    OBSERVER_ALERT_INTERVAL_MS: 60_000,
    OBSERVER_PENDING_REPORT_INTERVAL_MS: 10_000,
    OBSERVER_HTTP_TIMEOUT_MS: 5000,
    MONITORING_ERROR_RATE_THRESHOLD: 0.05,
    MONITORING_ERROR_RATE_WINDOW_SEC: 300,
    MONITORING_ALERT_MIN_REQUESTS: 20,
    MONITORING_BUDGET_ALERT_RATIO: 0.8,
    MONITORING_ALERT_COOLDOWN_SEC: 1800,
    MONITORING_QUEUE_OLDEST_AGE_SEC: 300,
    MONITORING_AUDIT_RETENTION_DAYS: 90,
    MONITORING_DELIVERY_TIMEOUT_MS: 10000,
    TELEGRAM_BOT_TOKEN: 'bot-token',
    TELEGRAM_CHAT_ID: 'chat-id',
    TELEGRAM_API_BASE_URL: 'https://api.telegram.org',
    OBSERVER_DELIVERY_MAX_ATTEMPTS: 2,
    OBSERVER_DELIVERY_RETRY_BASE_MS: 1,
    WORKER_HEARTBEAT_MS_FOR_ALERTS: 10000,
    ...overrides,
  };
}

function summary(overrides: Record<string, unknown> = {}) {
  return {
    period: { from: '2026-12-17T09:00:00.000Z', to: '2026-12-18T09:00:00.000Z' },
    requests_total: 100,
    cost_usd: { llm: 0.5, embeddings: 0, total: 0.5 },
    tokens: { prompt: 1000, completion: 500, embedding: 200 },
    latency_ms: { p50: 100, p95: 300, p99: 400, n: 100 },
    error_rate: 0.2,
    retry_rate: 0.02,
    tools: [],
    budget: { scope: 'daily', limit_usd: 5, used_usd: 1, remaining_usd: 4, ratio: 0.2, exceeded: false },
    sources: { postgres: 'ok', prometheus: 'ok', degraded: false },
    health: {
      worker_online: true,
      worker_heartbeat_age_seconds: 5,
      queues: [{ queue: 'reels-pipeline', depth: 0, oldest_age_seconds: 0 }],
    },
    ...overrides,
  };
}

interface Call {
  method: string;
  path: string;
  body: Record<string, unknown> | null;
}

function fakeFetch(options: {
  summary?: Record<string, unknown>;
  openAlerts?: Array<Record<string, unknown>>;
  reportResponse?: Record<string, unknown>;
  alertResponse?: Record<string, unknown>;
} = {}) {
  const calls: Call[] = [];
  let openAlerts = options.openAlerts ?? [];
  const fetchImpl = (async (input: unknown, init?: RequestInit) => {
    const url = new URL(String(input));
    const method = init?.method ?? 'GET';
    const body = init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : null;
    calls.push({ method, path: url.pathname, body });
    const json = (value: unknown, status = 200) =>
      new Response(JSON.stringify(value), { status, headers: { 'content-type': 'application/json' } });
    if (url.pathname === '/v1/monitoring/summary') return json(options.summary ?? summary());
    if (url.pathname === '/v1/monitoring/top') {
      return json({
        items: [
          {
            rank: 1,
            request_id: 'req-1',
            trace_id: 'trace-1',
            kind: 'job',
            job_id: 'job-1',
            turn_id: null,
            cost_usd: 0.2,
            tokens: 500,
            latency_ms: 250,
            tools_count: 0,
            attempts: 1,
            status: 'succeeded',
            error_code: null,
            created_at: '2026-12-18T08:00:00.000Z',
          },
        ],
        period: { from: '2026-12-17T09:00:00.000Z', to: '2026-12-18T09:00:00.000Z' },
        sources: { postgres: 'ok', prometheus: 'ok', degraded: false },
      });
    }
    if (url.pathname === '/v1/monitoring/tool-calls') {
      return json({ items: [{ tool: 'knowledge.search', total: 2, succeeded: 2, failed: 0, latency_ms: { p50: 10, p95: 20, p99: 30, n: 2 } }], period: {} });
    }
    if (url.pathname === '/v1/internal/monitoring/observer/reports' && method === 'POST') {
      return json(options.reportResponse ?? { id: 'report-1', status: 'generated', delivery_status: 'pending', is_new: true });
    }
    if (url.pathname === '/v1/internal/monitoring/observer/deliveries' && method === 'POST') {
      return json({ id: 'delivery-1', trace_id: 'trace', status: body?.status ?? 'delivered', is_new: true });
    }
    if (url.pathname === '/v1/internal/monitoring/observer/runs' && method === 'POST') {
      return json({ id: 'run-1', trace_id: 'trace', status: 'completed', is_new: true });
    }
    if (url.pathname === '/v1/internal/monitoring/observer/alerts' && method === 'POST') {
      // Как и реальный audit-endpoint: is_new=true только для первого открытия
      // данного dedup_key; повторное открытие уже открытого алерта — is_new=false.
      const alreadyOpen = openAlerts.some((a) => a.dedup_key === body?.dedup_key && a.status === 'open');
      if (body?.status === 'open') {
        openAlerts = [
          {
            id: 'alert-1',
            rule: String(body.rule),
            status: 'open',
            dedup_key: String(body.dedup_key),
            last_notified_at: String(options.alertResponse?.last_notified_at ?? new Date().toISOString()),
            first_fired_at: new Date().toISOString(),
          },
        ];
      } else {
        openAlerts = [];
      }
      return json({
        ...(options.alertResponse ?? { id: 'alert-1', status: 'open' }),
        is_new: body?.status === 'open' ? !alreadyOpen : false,
      });
    }
    if (url.pathname === '/v1/internal/monitoring/observer/alerts' && method === 'GET') {
      return json({ items: openAlerts });
    }
    if (url.pathname === '/v1/internal/monitoring/observer/pending-reports' && method === 'GET') {
      return json({ items: [] });
    }
    return json({ error: { code: 'NOT_FOUND', message: 'not found' } }, 404);
  }) as typeof fetch;
  return { fetchImpl, calls };
}

test('observer: отчёт по расписанию детерминирован, содержит расход/топ/ошибки/бюджет/health, доставка и audit', async () => {
  const { fetchImpl, calls } = fakeFetch();
  const sent: string[] = [];
  const service = new ObserverService(config(), new ObserverMetrics(), {
    fetchImpl,
    sendTelegram: async (text) => {
      sent.push(text);
    },
    log: () => undefined,
  });
  const result = await service.runScheduledReport(new Date('2026-12-18T09:00:20Z'));
  assert.equal(result.status, 'delivered');
  assert.equal(sent.length, 1);
  const text = sent[0]!;
  assert.match(text, /Период UTC: 2026-12-17T09:00:00.000Z — 2026-12-18T09:00:00.000Z/);
  assert.match(text, /Расход USD: всего 0.5, LLM 0.5, embeddings 0/);
  assert.match(text, /Токены: prompt 1000, completion 500, embedding 200/);
  assert.match(text, /Запросов: 100; доля ошибок 20\.00%/);
  assert.match(text, /Самые дорогие: req-1/);
  assert.match(text, /Самые медленные: req-1/);
  assert.match(text, /Инструменты: knowledge\.search: 2/);
  assert.match(text, /Бюджет: 1 \/ 5 USD/);
  assert.match(text, /worker online/);
  assert.match(text, /prometheus=ok/);
  const reportCall = calls.find((c) => c.path.endsWith('/observer/reports'));
  assert.ok(reportCall?.body?.idempotency_key === 'scheduled:2026-12-17T09:00:00.000Z:2026-12-18T09:00:00.000Z');
  assert.equal((reportCall?.body?.payload as Record<string, unknown>).error_rate, 0.2);
  assert.ok(calls.some((c) => c.path.endsWith('/observer/deliveries') && c.body?.status === 'delivered'));
  assert.ok(calls.some((c) => c.path.endsWith('/observer/runs')));
});

test('observer: идемпотентность периода — уже доставленный отчёт не дублирует Telegram', async () => {
  const { fetchImpl } = fakeFetch({
    reportResponse: { id: 'report-1', status: 'delivered', delivery_status: 'delivered', is_new: false },
  });
  const sent: string[] = [];
  const service = new ObserverService(config(), new ObserverMetrics(), {
    fetchImpl,
    sendTelegram: async (text) => {
      sent.push(text);
    },
    log: () => undefined,
  });
  const result = await service.runScheduledReport(new Date('2026-12-18T09:00:20Z'));
  assert.equal(result.status, 'delivered');
  assert.equal(sent.length, 0);
});

test('observer: degraded/недоступность источника явно отражается в отчёте, а не «всё хорошо»', async () => {
  const { fetchImpl } = fakeFetch({
    summary: summary({ sources: { postgres: 'ok', prometheus: 'unavailable', degraded: true } }),
  });
  const sent: string[] = [];
  const service = new ObserverService(config(), new ObserverMetrics(), {
    fetchImpl,
    sendTelegram: async (text) => {
      sent.push(text);
    },
    log: () => undefined,
  });
  await service.runScheduledReport(new Date('2026-12-18T09:00:20Z'));
  assert.match(sent[0]!, /DEGRADED/);
  assert.match(sent[0]!, /prometheus=unavailable/);
});

test('observer: алерт error_spike срабатывает при n>=20 и ошибке выше порога; cooldown не спамит', async () => {
  const { fetchImpl, calls } = fakeFetch({
    summary: summary({ requests_total: 100, error_rate: 0.2 }),
    alertResponse: { id: 'alert-1', status: 'open', is_new: true, last_notified_at: null },
  });
  const sent: string[] = [];
  const service = new ObserverService(config(), new ObserverMetrics(), {
    fetchImpl,
    sendTelegram: async (text) => {
      sent.push(text);
    },
    log: () => undefined,
  });
  // now берём от реальных часов: fake выставляет last_notified_at текущим временем,
  // и cooldown должен считаться от него же (как в production с now() БД).
  const base = new Date();
  const first = await service.evaluateAlerts(base);
  assert.deepEqual(first.fired, ['error_spike']);
  assert.ok(sent.some((m) => m.includes('[ALERT] error_spike')));
  assert.ok(sent.some((m) => m.includes('n=100')));
  assert.ok(calls.some((c) => c.path.endsWith('/observer/alerts') && c.body?.rule === 'error_spike'));

  // Второй проход: тот же алерт уже открыт и недавно доставлен → без нового сообщения.
  sent.length = 0;
  const second = await service.evaluateAlerts(new Date(base.getTime() + 60_000));
  assert.equal(second.fired.length, 0);
  assert.equal(sent.filter((m) => m.includes('[ALERT] error_spike')).length, 0);
});

test('observer: на здоровом сервисе (n ниже минимума) ложных алертов нет; условие снято → resolved', async () => {
  const healthyFetch = fakeFetch({
    summary: summary({
      requests_total: 5,
      error_rate: 0.2,
      budget: { scope: 'daily', limit_usd: 5, used_usd: 0.1, remaining_usd: 4.9, ratio: 0.02, exceeded: false },
    }),
  });
  const sent: string[] = [];
  const service = new ObserverService(config(), new ObserverMetrics(), {
    fetchImpl: healthyFetch.fetchImpl,
    sendTelegram: async (text) => {
      sent.push(text);
    },
    log: () => undefined,
  });
  const result = await service.evaluateAlerts(new Date('2026-12-18T09:00:00Z'));
  assert.deepEqual(result.fired, []);
  assert.equal(sent.length, 0);

  // Открытый алерт, условие которого больше не выполняется, закрывается и уведомляет resolved.
  const resolveFetch = fakeFetch({
    summary: summary({ requests_total: 5, error_rate: 0 }),
    openAlerts: [
      {
        id: 'alert-1',
        rule: 'error_spike',
        status: 'open',
        dedup_key: 'error_spike:300:0.05',
        last_notified_at: new Date().toISOString(),
        first_fired_at: new Date().toISOString(),
      },
    ],
  });
  const sent2: string[] = [];
  const service2 = new ObserverService(config(), new ObserverMetrics(), {
    fetchImpl: resolveFetch.fetchImpl,
    sendTelegram: async (text) => {
      sent2.push(text);
    },
    log: () => undefined,
  });
  const resolved = await service2.evaluateAlerts(new Date('2026-12-18T09:00:00Z'));
  assert.deepEqual(resolved.resolved, ['error_spike']);
  assert.ok(sent2.some((m) => m.includes('[RESOLVED] error_spike')));
});

test('observer config: узкий env без AppModule/LLM/S3, health 3003 и metrics 9465 по умолчанию, токены обязательны', () => {
  const cfg = loadObserverConfig({
    MONITORING_AGENT_TOKEN: 'agent',
    OBSERVER_SERVICE_TOKEN: 'service',
    // Эти переменные не должны попасть в узкий конфиг observer.
    DATABASE_URL: 'postgres://secret',
    OPENAI_API_KEY: 'not-used',
    LLM_API_KEY: 'not-used',
    S3_SECRET_ACCESS_KEY: 'not-used',
  });
  assert.equal(cfg.OBSERVER_HEALTH_PORT, 3003);
  assert.equal(cfg.OBSERVER_METRICS_PORT, 9465);
  assert.equal(cfg.OBSERVER_QUEUE_NAME, 'reels-observer');
  assert.equal(cfg.OBSERVER_DATABASE_URL, undefined, 'observer не получает бизнес-DATABASE_URL');
  assert.equal((cfg as unknown as Record<string, unknown>).OPENAI_API_KEY, undefined);
  assert.equal((cfg as unknown as Record<string, unknown>).LLM_API_KEY, undefined);
  assert.equal((cfg as unknown as Record<string, unknown>).DATABASE_URL, undefined);
  assert.throws(() => loadObserverConfig({}), /MONITORING_AGENT_TOKEN|OBSERVER_SERVICE_TOKEN/);
});

test('observer entrypoint: отдельный процесс (не AppModule), start:observer указывает на dist/observer.js', () => {
  const entry = fs.readFileSync(path.join(process.cwd(), 'src/observer.ts'), 'utf8');
  const runtime = fs.readFileSync(path.join(process.cwd(), 'src/observer/runtime.ts'), 'utf8');
  assert.ok(!entry.includes('AppModule') && !entry.includes('createApiApp'));
  assert.ok(!runtime.includes('AppModule') && !runtime.includes('bootstrap'));
  const pkg = JSON.parse(fs.readFileSync(path.join(process.cwd(), 'package.json'), 'utf8')) as {
    scripts: Record<string, string>;
  };
  assert.equal(pkg.scripts['start:observer'], 'node dist/observer.js');
});

test('observer: matchesCron 5-польный fallback', () => {
  assert.equal(matchesCron('0 9 * * *', new Date('2026-12-18T09:00:20Z')), true);
  assert.equal(matchesCron('0 9 * * *', new Date('2026-12-18T09:01:20Z')), false);
  assert.equal(matchesCron('*/15 * * * *', new Date('2026-12-18T09:45:00Z')), true);
  assert.equal(matchesCron('*/15 * * * *', new Date('2026-12-18T09:46:00Z')), false);
  assert.equal(matchesCron('0 9 * * *', new Date('2026-12-18T08:00:00Z')), false);
  assert.equal(matchesCron('bad cron', new Date()), false);
});

test('Telegram: только исходящий sendMessage владельцу, без входящего webhook/polling; ошибки не раскрывают токен', async () => {
  const settings = config();
  const calls: Array<{ url: string; init: RequestInit }> = [];
  const fakeFetch = (async (input: unknown, init?: RequestInit) => {
    calls.push({ url: String(input), init: init ?? {} });
    return new Response(JSON.stringify({ ok: true, result: { message_id: 42 } }), {
      status: 200,
      headers: { 'content-type': 'application/json' },
    });
  }) as typeof fetch;
  const result = await sendTelegramMessage(settings, 'Тестовое сообщение владельцу', fakeFetch);
  assert.equal(result.messageId, 42);
  assert.equal(calls.length, 1);
  assert.equal(calls[0]!.url, 'https://api.telegram.org/botbot-token/sendMessage');
  assert.equal(calls[0]!.init.method, 'POST');
  assert.equal((calls[0]!.init.headers as Record<string, string>)['content-type'], 'application/json');
  const body = JSON.parse(String(calls[0]!.init.body)) as Record<string, unknown>;
  assert.equal(body.chat_id, 'chat-id');
  assert.equal(body.text, 'Тестовое сообщение владельцу');
  assert.equal(body.disable_web_page_preview, true);

  const notConfigured = async (): Promise<{ messageId: number | null }> =>
    sendTelegramMessage({ ...settings, TELEGRAM_BOT_TOKEN: undefined }, 'x', fakeFetch);
  await assert.rejects(notConfigured, (error: unknown) => {
    assert.ok(error instanceof TelegramUnavailableError);
    assert.equal(error.code, 'TELEGRAM_NOT_CONFIGURED');
    return true;
  });

  const failedFetch = (async () => new Response('no', { status: 500 })) as typeof fetch;
  await assert.rejects(
    () => sendTelegramMessage(settings, 'x', failedFetch),
    (error: unknown) => {
      assert.ok(error instanceof TelegramUnavailableError);
      assert.equal(error.code, 'TELEGRAM_HTTP_500');
      return true;
    },
  );
});

test('observer: budget alert при приближении/превышении дневного бюджета', async () => {
  const { fetchImpl, calls } = fakeFetch({
    summary: summary({
      requests_total: 10,
      error_rate: 0,
      budget: { scope: 'daily', limit_usd: 5, used_usd: 4.5, remaining_usd: 0.5, ratio: 0.9, exceeded: false },
    }),
    alertResponse: { id: 'alert-budget', status: 'open', is_new: true, last_notified_at: null },
  });
  const sent: string[] = [];
  const service = new ObserverService(config(), new ObserverMetrics(), {
    fetchImpl,
    sendTelegram: async (text) => {
      sent.push(text);
    },
    log: () => undefined,
  });
  const result = await service.evaluateAlerts(new Date());
  assert.ok(result.fired.includes('budget'));
  const message = sent.find((m) => m.includes('[ALERT] budget'));
  assert.ok(message);
  assert.match(message!, /used=4\.5 \/ limit=5 USD/);
  assert.match(message!, /ratio 0\.9/);
  assert.ok(calls.some((c) => c.path.endsWith('/observer/alerts') && c.body?.rule === 'budget'));
});

test('observer: queue_backlog при глубокой/старой очереди; healthy пустая очередь не алертит', async () => {
  const { fetchImpl } = fakeFetch({
    summary: summary({
      requests_total: 0,
      error_rate: 0,
      health: {
        worker_online: true,
        worker_heartbeat_age_seconds: 1,
        queues: [
          { queue: 'reels-pipeline', depth: 5, oldest_age_seconds: 600 },
          { queue: 'reels-render', depth: 0, oldest_age_seconds: 0 },
        ],
      },
    }),
    alertResponse: { id: 'alert-queue', status: 'open', is_new: true, last_notified_at: null },
  });
  const sent: string[] = [];
  const service = new ObserverService(config(), new ObserverMetrics(), {
    fetchImpl,
    sendTelegram: async (text) => {
      sent.push(text);
    },
    log: () => undefined,
  });
  const result = await service.evaluateAlerts(new Date());
  assert.ok(result.fired.includes('queue_backlog'));
  const message = sent.find((m) => m.includes('[ALERT] queue_backlog'));
  assert.ok(message);
  assert.match(message!, /queue=reels-pipeline, depth=5/);
  assert.match(message!, /порог 300с/);

  const healthyFetch = fakeFetch({
    summary: summary({
      requests_total: 0,
      error_rate: 0,
      health: {
        worker_online: true,
        worker_heartbeat_age_seconds: 1,
        queues: [{ queue: 'reels-pipeline', depth: 0, oldest_age_seconds: 0 }],
      },
    }),
  });
  const healthySent: string[] = [];
  const healthy = new ObserverService(config(), new ObserverMetrics(), {
    fetchImpl: healthyFetch.fetchImpl,
    sendTelegram: async (text) => {
      healthySent.push(text);
    },
    log: () => undefined,
  });
  const healthyResult = await healthy.evaluateAlerts(new Date());
  assert.deepEqual(healthyResult.fired, []);
  assert.equal(healthySent.length, 0);
});

test('observer: остановленный worker — алерт worker_down по метрикам, observer остаётся жив', async () => {
  const { fetchImpl } = fakeFetch({
    summary: summary({
      requests_total: 10,
      error_rate: 0,
      health: {
        worker_online: false,
        worker_heartbeat_age_seconds: 120,
        queues: [{ queue: 'reels-pipeline', depth: 3, oldest_age_seconds: 180 }],
      },
    }),
    alertResponse: { id: 'alert-worker', status: 'open', is_new: true, last_notified_at: null },
  });
  const sent: string[] = [];
  const service = new ObserverService(config(), new ObserverMetrics(), {
    fetchImpl,
    sendTelegram: async (text) => {
      sent.push(text);
    },
    log: () => undefined,
  });
  const result = await service.evaluateAlerts(new Date('2026-12-18T09:00:00Z'));
  assert.ok(result.fired.includes('worker_down'));
  const message = sent.find((m) => m.includes('[ALERT] worker_down'));
  assert.ok(message);
  assert.match(message!, /worker_online=false/);
  assert.match(message!, /heartbeat_age=120/);
  assert.match(message!, /Observer жив/);
  assert.match(message!, /reels-pipeline/);
});
