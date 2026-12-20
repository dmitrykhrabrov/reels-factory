import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import net from 'node:net';
import {
  completeScriptFlow,
  createLegacyJob,
  createRuntime,
  hasDatabase,
  http,
  login,
  resetDatabase,
  testBaseUrl,
  TEST_AUTHOR,
  TEST_OWNER,
  waitForJob,
} from '../support/harness';
import { loadObserverConfig } from '../../src/observer/observer-config';
import { SEED_TEMPLATE_IDS } from '../../src/seed/seed-data';
import { ObserverMetrics } from '../../src/observer/observer-metrics';
import { ObserverService } from '../../src/observer/observer.service';
import { startObserverRuntime } from '../../src/observer/runtime';
import {
  makeTxt,
  SAMPLE_RAG_TEXT,
  sqlRows,
  uploadDocument,
  waitForDocument,
} from '../support/rag-fixtures';

const skip = !hasDatabase;

async function createSucceededJob(app: any, token: string): Promise<string> {
  const templateId = SEED_TEMPLATE_IDS.quote_card;
  const created = await createLegacyJob(app, token, templateId, randomUUID());
  assert.equal(created.status, 202, JSON.stringify(created.body));
  const jobId = created.body.job_id as string;
  const awaiting = await waitForJob(app, token, jobId, ['awaiting_selection']);
  const select = await http(app, {
    method: 'POST',
    url: `/v1/jobs/${jobId}/select-idea`,
    token,
    headers: { 'idempotency-key': randomUUID() },
    payload: { idea_id: awaiting.ideas[0].idea_id },
  });
  assert.equal(select.status, 202, JSON.stringify(select.body));
  await completeScriptFlow(app, token, jobId);
  return jobId;
}

function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const address = server.address();
      if (!address || typeof address === 'string') {
        server.close();
        reject(new Error('не удалось получить свободный порт'));
        return;
      }
      const port = address.port;
      server.close(() => resolve(port));
    });
  });
}

function observerConfig(baseUrl: string, overrides: Record<string, string> = {}) {
  return loadObserverConfig({
    ...process.env,
    MONITORING_API_URL: baseUrl,
    OBSERVER_AUDIT_API_URL: baseUrl,
    OBSERVER_HTTP_TIMEOUT_MS: '3000',
    OBSERVER_ALERT_INTERVAL_MS: '1000',
    OBSERVER_PENDING_REPORT_INTERVAL_MS: '1000',
    TELEGRAM_BOT_TOKEN: 'observer-test-token',
    TELEGRAM_CHAT_ID: 'observer-test-chat',
    ...overrides,
  });
}

test(
  'S3 observer: отчёт по расписанию через read-only API и audit, идемпотентность, ручной pending-report, алерты worker_down/resolved',
  { skip },
  async (t) => {
    await resetDatabase();
    // Редкий heartbeat worker: иначе его таймер (500 мс) вернёт online между
    // шагами test и down/resolved станет гонкой.
    const runtime = await createRuntime({ WORKER_HEARTBEAT_MS: '600000' });
    t.after(() => runtime.close());
    const app = runtime.app;
    const ownerToken = await login(app, TEST_OWNER);
    const authorToken = await login(app, TEST_AUTHOR);
    const baseUrl = testBaseUrl(app);

    await createSucceededJob(app, authorToken);
    const doc = await uploadDocument(app, ownerToken, randomUUID(), {
      fileName: 'observer-rag.txt',
      mime: 'text/plain',
      buffer: makeTxt(SAMPLE_RAG_TEXT),
      title: 'RAG для observer',
      version: '1',
    });
    assert.equal(doc.status, 202, JSON.stringify(doc.body));
    await waitForDocument(app, ownerToken, doc.body.document_id, ['indexed']);

    const config = observerConfig(baseUrl);
    const sent: string[] = [];
    const service = new ObserverService(config, new ObserverMetrics(), {
      sendTelegram: async (text) => {
        sent.push(text);
      },
    });

    // Отчёт за период, включающий только что созданные события.
    const reportNow = new Date(Math.ceil(Date.now() / 60_000) * 60_000 + 60_000);
    const first = await service.runScheduledReport(reportNow);
    assert.equal(first.status, 'delivered');
    assert.ok(first.reportId);
    assert.equal(sent.length, 1);
    const text = sent[0]!;
    assert.match(text, /Reels Factory — сводка observer/);
    assert.match(text, /Период UTC: .+ — .+/);
    assert.match(text, /Расход USD: всего .+, LLM .+, embeddings 0/);
    assert.match(text, /Токены: prompt \d+, completion \d+, embedding [1-9]\d*/);
    assert.match(text, /Запросов: [1-9]\d*; доля ошибок 0\.00%/);
    assert.match(text, /Latency мс: p50 .+, p95 .+/);
    assert.match(text, /Самые дорогие: /);
    assert.match(text, /Самые медленные: /);
    assert.match(text, /Инструменты: /);
    assert.match(text, /Бюджет: /);
    assert.match(text, /Health: worker online/);
    assert.match(text, /Источник: postgres\/events; prometheus=/);
    assert.match(text, /trace_id: [0-9a-f-]{36}/);

    // Тот же период/ключ — повторно не доставляет.
    const second = await service.runScheduledReport(reportNow);
    assert.equal(second.status, 'delivered');
    assert.equal(sent.length, 1, 'уже доставленный отчёт не дублируется');
    const reportRows = await sqlRows<{
      id: string;
      report_type: string;
      status: string;
      delivery_status: string;
      payload: Record<string, any>;
    }>('SELECT id, report_type, status, delivery_status, payload FROM monitoring_reports WHERE id = $1', [
      first.reportId,
    ]);
    assert.equal(reportRows.length, 1);
    assert.equal(reportRows[0]!.report_type, 'scheduled');
    assert.equal(reportRows[0]!.status, 'delivered');
    assert.equal(reportRows[0]!.delivery_status, 'delivered');
    assert.equal(reportRows[0]!.payload.cost_usd.embeddings, 0);
    assert.equal(reportRows[0]!.payload.health.worker_online, true);
    const deliveries = await sqlRows<{ count: number }>(
      `SELECT count(*)::int AS count FROM monitoring_deliveries WHERE report_id = $1 AND status = 'delivered'`,
      [first.reportId],
    );
    assert.equal(deliveries[0]!.count, 1);
    const runs = await sqlRows<{ count: number }>(
      `SELECT count(*)::int AS count FROM monitoring_observer_runs WHERE report_id = $1 AND status = 'completed'`,
      [first.reportId],
    );
    assert.ok(runs[0]!.count >= 1, 'каждый запуск observer аудируется, повтор периода — тоже');

    // Ручной отчёт через API лежит в очереди observer и обрабатывается им.
    const manualFrom = new Date(Date.now() - 3600_000).toISOString();
    const manualTo = new Date(Date.now() + 60_000).toISOString();
    const manual = await http(app, {
      method: 'POST',
      url: '/v1/monitoring/reports',
      token: ownerToken,
      headers: { 'idempotency-key': randomUUID() },
      payload: { from: manualFrom, to: manualTo },
    });
    assert.equal(manual.status, 202, JSON.stringify(manual.body));
    const processed = await service.processPendingReports();
    assert.equal(processed, 1);
    const sentAfterManual = sent.length;
    assert.equal(sentAfterManual, 2);
    const manualRow = await sqlRows<{ status: string; delivery_status: string }>(
      'SELECT status, delivery_status FROM monitoring_reports WHERE id = $1',
      [manual.body.report_id],
    );
    assert.equal(manualRow[0]!.delivery_status, 'delivered');

    // Здоровое состояние: ложных алертов нет.
    const healthy = await service.evaluateAlerts(reportNow);
    assert.deepEqual(healthy.fired, []);
    assert.ok(!sent.some((message) => message.includes('[ALERT]')));

    // S3-16: worker остановлен (heartbeat устарел) — observer жив и шлёт worker_down.
    await sqlRows(`UPDATE worker_heartbeats SET last_seen_at = now() - interval '1 hour'`);
    const down = await service.evaluateAlerts(reportNow);
    assert.ok(down.fired.includes('worker_down'));
    const downMessage = sent.find((message) => message.includes('[ALERT] worker_down'));
    assert.ok(downMessage);
    assert.match(downMessage!, /worker_online=false/);
    assert.match(downMessage!, /heartbeat_age=/);
    assert.match(downMessage!, /Observer жив/);
    const downAgain = await service.evaluateAlerts(reportNow);
    assert.ok(!downAgain.fired.includes('worker_down'), 'cooldown/дедупликация не спамит');
    assert.equal(sent.filter((message) => message.includes('[ALERT] worker_down')).length, 1);

    // Восстановление: heartbeat свежий — открытый алерт закрывается (resolved).
    await sqlRows(`UPDATE worker_heartbeats SET last_seen_at = now()`);
    const resolved = await service.evaluateAlerts(reportNow);
    assert.ok(resolved.resolved.includes('worker_down'));
    assert.ok(sent.some((message) => message.includes('[RESOLVED] worker_down')));

    const alerts = await http(app, { method: 'GET', url: '/v1/monitoring/alerts', token: ownerToken });
    assert.equal(alerts.status, 200);
    assert.ok(alerts.body.items.some((item: any) => item.rule === 'worker_down' && item.status === 'resolved'));
  },
);

test('S3 observer runtime: отдельный процесс поднимает health и metrics на своих портах, без AppModule', { skip }, async (t) => {
  await resetDatabase();
  const runtime = await createRuntime();
  const baseUrl = testBaseUrl(runtime.app);
  const healthPort = await freePort();
  const metricsPort = await freePort();
  const observer = await startObserverRuntime({
    ...process.env,
    MONITORING_API_URL: baseUrl,
    OBSERVER_AUDIT_API_URL: baseUrl,
    MONITORING_AGENT_TOKEN: process.env.MONITORING_AGENT_TOKEN,
    OBSERVER_SERVICE_TOKEN: process.env.OBSERVER_SERVICE_TOKEN,
    OBSERVER_DATABASE_URL: '',
    OBSERVER_HEALTH_PORT: String(healthPort),
    OBSERVER_METRICS_PORT: String(metricsPort),
    OBSERVER_ALERT_INTERVAL_MS: '60000',
    OBSERVER_PENDING_REPORT_INTERVAL_MS: '60000',
    OBSERVER_HTTP_TIMEOUT_MS: '3000',
  });
  t.after(async () => {
    await observer.stop();
    await runtime.close();
  });

  const health = await fetch(`http://127.0.0.1:${healthPort}/health/ready`);
  assert.equal(health.status, 200);
  const healthBody = (await health.json()) as { status: string; service: string };
  assert.equal(healthBody.status, 'ok');
  assert.equal(healthBody.service, 'observer');
  const metrics = await fetch(`http://127.0.0.1:${metricsPort}/metrics`);
  assert.equal(metrics.status, 200);
  const text = await metrics.text();
  assert.match(text, /# TYPE reels_observer_runs_total counter/);
  assert.match(text, /# TYPE reels_observer_deliveries_total counter/);
  assert.match(text, /# TYPE reels_observer_alerts_fired_total counter/);
  assert.equal(observer.config.OBSERVER_HEALTH_PORT, healthPort);
  assert.equal(observer.config.OBSERVER_METRICS_PORT, metricsPort);
});

test('S3 observer: недоступный monitoring API — честный failed-отчёт, degraded-уведомление и audit failed', { skip }, async (t) => {
  await resetDatabase();
  const runtime = await createRuntime();
  t.after(() => runtime.close());
  const app = runtime.app;
  const baseUrl = testBaseUrl(app);
  const config = observerConfig(baseUrl, { MONITORING_API_URL: 'http://127.0.0.1:1' });
  const sent: string[] = [];
  const service = new ObserverService(config, new ObserverMetrics(), {
    sendTelegram: async (text) => {
      sent.push(text);
    },
  });
  const result = await service.runScheduledReport(new Date());
  assert.equal(result.status, 'failed');
  assert.ok(sent.some((message) => message.includes('недоступен') && message.includes('не сформирован')));
  const failedRuns = await sqlRows<{ count: number }>(
    `SELECT count(*)::int AS count FROM monitoring_observer_runs WHERE status = 'failed'`,
  );
  assert.ok(failedRuns[0]!.count >= 1);

  // Алерты при недоступном API тоже не молчат и не выдают нули за норму.
  // Свежий экземпляр — чтобы не действовал cooldown предыдущего degraded-сообщения.
  const alertSent: string[] = [];
  const alertService = new ObserverService(config, new ObserverMetrics(), {
    sendTelegram: async (text) => {
      alertSent.push(text);
    },
  });
  const alerts = await alertService.evaluateAlerts(new Date());
  assert.deepEqual(alerts.fired, []);
  assert.ok(alertSent.some((message) => message.includes('оценка алертов не выполнена')));
});
