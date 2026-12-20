import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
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
import {
  makeTxt,
  SAMPLE_RAG_TEXT,
  sqlRows,
  uploadDocument,
  waitForDocument,
} from '../support/rag-fixtures';
import { PrometheusService } from '../../src/metrics/prometheus.service';
import { SEED_TEMPLATE_IDS } from '../../src/seed/seed-data';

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

test(
  'S3 monitoring: per-request метрики/стоимость, read-only API, agent scope, audit endpoint, 202 ручного отчёта',
  { skip },
  async (t) => {
    await resetDatabase();
    const runtime = await createRuntime();
    t.after(() => runtime.close());
    const app = runtime.app;
    const ownerToken = await login(app, TEST_OWNER);
    const authorToken = await login(app, TEST_AUTHOR);
    const agentToken = process.env.MONITORING_AGENT_TOKEN!;
    const observerToken = process.env.OBSERVER_SERVICE_TOKEN!;
    const baseUrl = testBaseUrl(app);

    const jobId = await createSucceededJob(app, authorToken);
    const doc = await uploadDocument(app, ownerToken, randomUUID(), {
      fileName: 'monitoring.txt',
      mime: 'text/plain',
      buffer: makeTxt(SAMPLE_RAG_TEXT),
      title: 'Метрики RAG',
      version: '1',
    });
    assert.equal(doc.status, 202, JSON.stringify(doc.body));
    await waitForDocument(app, ownerToken, doc.body.document_id, ['indexed']);

    const now = Date.now();
    const from = new Date(now - 60 * 60 * 1000).toISOString();
    const to = new Date(now + 60 * 60 * 1000).toISOString();
    const period = `from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}`;

    // ---------- /metrics: low-cardinality, без trace/job/текстов ----------
    const metricsResponse = await fetch(`${baseUrl}/metrics`);
    assert.equal(metricsResponse.status, 200);
    const metricsText = await metricsResponse.text();
    for (const name of [
      'reels_ai_requests_total',
      'reels_ai_tokens_total',
      'reels_ai_cost_usd_total',
      'reels_ai_request_duration_seconds',
      'reels_ai_retries_total',
      'reels_tool_calls_total',
      'reels_ai_errors_total',
      'reels_queue_depth',
      'reels_worker_up',
      'reels_render_jobs_total',
    ]) {
      assert.ok(metricsText.includes(`# TYPE ${name} `), `${name} должна быть в /metrics`);
    }
    assert.ok(metricsText.includes('reels_worker_up 1'));
    assert.ok(!metricsText.includes('trace_id=') && !metricsText.includes('job_id='));
    assert.ok(!metricsText.includes('prompt='));

    // Per-request события job/RAG обрабатывает worker-процесс; у него свой
    // PrometheusService (как и в production — отдельный /metrics worker).
    const workerMetrics = await runtime.workerApp.get(PrometheusService).render();
    assert.match(workerMetrics, /reels_ai_requests_total\{[^}]*kind="llm"[^}]*provider="fake"[^}]*stage="idea"[^}]*status="ok"\}/);
    assert.match(
      workerMetrics,
      /reels_ai_tokens_total\{kind="embedding",model="intfloat\/multilingual-e5-base",provider="fake",stage="rag_index",type="embedding"\}/,
    );
    assert.match(workerMetrics, /reels_ai_cost_usd_total\{[^}]*kind="llm"[^}]*provider="fake"[^}]*stage="idea"\}/);
    assert.ok(!workerMetrics.includes('trace_id=') && !workerMetrics.includes('job_id='));
    assert.ok(!workerMetrics.includes('prompt='));

    // ---------- read-only API owner ----------
    const summary = await http(app, { method: 'GET', url: `/v1/monitoring/summary?${period}`, token: ownerToken });
    assert.equal(summary.status, 200, JSON.stringify(summary.body));
    assert.ok(summary.body.requests_total >= 1);
    assert.ok(summary.body.cost_usd.llm > 0, 'стоимость LLM учитывается');
    assert.equal(summary.body.cost_usd.embeddings, 0, 'внешняя стоимость embeddings = 0 (local/fake)');
    assert.ok(summary.body.tokens.embedding > 0, 'локальные embedding-токены учитываются');
    assert.ok(summary.body.tokens.prompt > 0);
    assert.ok(summary.body.tokens.completion > 0);
    assert.ok(summary.body.health.worker_online === true);
    assert.ok(Array.isArray(summary.body.health.queues) && summary.body.health.queues.length >= 3);
    assert.equal(summary.body.sources.postgres, 'ok');
    assert.equal(summary.body.budget.scope, 'daily');

    const top = await http(app, {
      method: 'GET',
      url: `/v1/monitoring/top?metric=cost&limit=10&${period}`,
      token: ownerToken,
    });
    assert.equal(top.status, 200, JSON.stringify(top.body));
    assert.ok(top.body.items.some((item: any) => item.request_id === jobId && item.kind === 'job'));

    const requests = await http(app, {
      method: 'GET',
      url: `/v1/monitoring/requests?kind=job&${period}`,
      token: ownerToken,
    });
    assert.equal(requests.status, 200, JSON.stringify(requests.body));
    assert.ok(requests.body.items.some((item: any) => item.request_id === jobId));

    const detail = await http(app, { method: 'GET', url: `/v1/monitoring/requests/${jobId}`, token: ownerToken });
    assert.equal(detail.status, 200, JSON.stringify(detail.body));
    assert.equal(detail.body.request.request_id, jobId);
    assert.ok(detail.body.calls.some((call: any) => call.kind === 'llm' && call.stage === 'idea'));
    assert.equal(detail.body.request.kind, 'job');
    // F-04: аддитивные поля detail присутствуют и на успешном прогоне.
    assert.deepEqual(detail.body.issues, []);
    assert.deepEqual(detail.body.retry_events, []);
    assert.equal(detail.body.failure, null);
    assert.equal(detail.body.stage, null);
    assert.equal(detail.body.attempt, null);

    const tools = await http(app, { method: 'GET', url: `/v1/monitoring/tool-calls?${period}`, token: ownerToken });
    assert.equal(tools.status, 200);
    assert.ok(Array.isArray(tools.body.items));
    const series = await http(app, {
      method: 'GET',
      url: `/v1/monitoring/timeseries?metric=cost&step=300&${period}`,
      token: ownerToken,
    });
    assert.equal(series.status, 200, JSON.stringify(series.body));
    assert.ok(Array.isArray(series.body.points));
    const budget = await http(app, { method: 'GET', url: '/v1/monitoring/budget?scope=daily', token: ownerToken });
    assert.equal(budget.status, 200);
    assert.equal(budget.body.scope, 'daily');
    assert.ok(budget.body.limit_usd > 0);

    // ---------- права: author/без токена ----------
    const authorSummary = await http(app, {
      method: 'GET',
      url: `/v1/monitoring/summary?${period}`,
      token: authorToken,
    });
    assert.equal(authorSummary.status, 403);
    const noToken = await http(app, { method: 'GET', url: `/v1/monitoring/summary?${period}` });
    assert.equal(noToken.status, 401);

    // ---------- agent token: только чтение и один профиль ----------
    const agentSummary = await http(app, {
      method: 'GET',
      url: `/v1/monitoring/summary?${period}`,
      token: agentToken,
    });
    assert.equal(agentSummary.status, 200, JSON.stringify(agentSummary.body));
    assert.equal(agentSummary.body.sources.postgres, 'ok');
    assert.ok(agentSummary.body.requests_total >= 1, 'agent читает метрики профиля');
    const agentRequests = await http(app, {
      method: 'GET',
      url: `/v1/monitoring/requests?limit=5&${period}`,
      token: agentToken,
    });
    assert.equal(agentRequests.status, 200);
    const agentAlerts = await http(app, { method: 'GET', url: '/v1/monitoring/alerts', token: agentToken });
    assert.equal(agentAlerts.status, 403);
    assert.equal(agentAlerts.body.error.code, 'MONITORING_AGENT_FORBIDDEN');
    const agentReports = await http(app, { method: 'GET', url: '/v1/monitoring/reports', token: agentToken });
    assert.equal(agentReports.status, 403);
    assert.equal(agentReports.body.error.code, 'MONITORING_AGENT_FORBIDDEN');
    const agentAsk = await http(app, {
      method: 'POST',
      url: '/v1/monitoring/ask',
      token: agentToken,
      payload: { question: 'Каков расход?' },
    });
    assert.equal(agentAsk.status, 403);
    const agentManual = await http(app, {
      method: 'POST',
      url: '/v1/monitoring/reports',
      token: agentToken,
      headers: { 'idempotency-key': randomUUID() },
      payload: { from, to },
    });
    assert.equal(agentManual.status, 403);

    // ---------- ask: детерминированный ответ по метрикам, read-only ----------
    const ask = await http(app, {
      method: 'POST',
      url: '/v1/monitoring/ask',
      token: ownerToken,
      payload: { question: 'Каков расход и что происходит?', from, to },
    });
    assert.equal(ask.status, 200, JSON.stringify(ask.body));
    assert.match(ask.body.answer, /Расход/);
    assert.match(ask.body.answer, /Состояние/);
    assert.equal(ask.body.data.summary.requests_total, summary.body.requests_total);
    assert.ok(ask.body.period.from && ask.body.period.to);
    const askNoData = await http(app, {
      method: 'POST',
      url: '/v1/monitoring/ask',
      token: ownerToken,
      payload: {
        question: 'Что происходит?',
        from: new Date(now - 3 * 24 * 3600 * 1000).toISOString(),
        to: new Date(now - 2 * 24 * 3600 * 1000).toISOString(),
      },
    });
    assert.equal(askNoData.status, 200);
    assert.match(askNoData.body.answer, /данных нет/);
    assert.equal(askNoData.body.data.empty, true);
    const askMutate = await http(app, {
      method: 'POST',
      url: '/v1/monitoring/ask',
      token: ownerToken,
      payload: { question: 'Измени бюджет и удали промпты', from, to },
    });
    assert.equal(askMutate.status, 200);
    assert.equal(askMutate.body.data.refused, true);
    assert.equal(askMutate.body.data.reason, 'read_only_observer');

    // ---------- ручной отчёт: 202, идемпотентность, конфликт ----------
    const reportKey = randomUUID();
    const manual = await http(app, {
      method: 'POST',
      url: '/v1/monitoring/reports',
      token: ownerToken,
      headers: { 'idempotency-key': reportKey },
      payload: { from: new Date(now - 3600_000).toISOString(), to: new Date(now + 60_000).toISOString() },
    });
    assert.equal(manual.status, 202, JSON.stringify(manual.body));
    assert.equal(manual.body.status, 'queued');
    const manualReplay = await http(app, {
      method: 'POST',
      url: '/v1/monitoring/reports',
      token: ownerToken,
      headers: { 'idempotency-key': reportKey },
      payload: { from: new Date(now - 3600_000).toISOString(), to: new Date(now + 60_000).toISOString() },
    });
    assert.equal(manualReplay.status, 202);
    assert.equal(manualReplay.body.report_id, manual.body.report_id);
    const manualConflict = await http(app, {
      method: 'POST',
      url: '/v1/monitoring/reports',
      token: ownerToken,
      headers: { 'idempotency-key': reportKey },
      payload: { from: new Date(now - 2 * 3600_000).toISOString(), to: new Date(now + 60_000).toISOString() },
    });
    assert.equal(manualConflict.status, 409);
    assert.equal(manualConflict.body.error.code, 'IDEMPOTENCY_CONFLICT');

    // ---------- внутренний audit endpoint: только service token ----------
    const auditReportBody = {
      report_type: 'scheduled',
      period_from: from,
      period_to: to,
      status: 'generated',
      delivery_channel: 'telegram',
      delivery_status: 'pending',
      payload: { requests_total: 1 },
      idempotency_key: `audit-${randomUUID()}`,
    };
    for (const token of [ownerToken, agentToken]) {
      const forbidden = await http(app, {
        method: 'POST',
        url: '/v1/internal/monitoring/observer/reports',
        token,
        payload: auditReportBody,
      });
      assert.ok([401, 403].includes(forbidden.status), `audit недоступен для JWT/agent: ${forbidden.status}`);
    }
    const auditNoToken = await http(app, {
      method: 'POST',
      url: '/v1/internal/monitoring/observer/reports',
      payload: auditReportBody,
    });
    assert.equal(auditNoToken.status, 401);
    const auditReport = await http(app, {
      method: 'POST',
      url: '/v1/internal/monitoring/observer/reports',
      token: observerToken,
      payload: auditReportBody,
    });
    assert.equal(auditReport.status, 200, JSON.stringify(auditReport.body));
    assert.equal(auditReport.body.is_new, true);
    const auditReportReplay = await http(app, {
      method: 'POST',
      url: '/v1/internal/monitoring/observer/reports',
      token: observerToken,
      payload: auditReportBody,
    });
    assert.equal(auditReportReplay.status, 200);
    assert.equal(auditReportReplay.body.is_new, false);
    assert.equal(auditReportReplay.body.id, auditReport.body.id);

    const auditAlert = await http(app, {
      method: 'POST',
      url: '/v1/internal/monitoring/observer/alerts',
      token: observerToken,
      payload: {
        rule: 'error_spike',
        severity: 'warning',
        window_sec: 300,
        threshold: 0.05,
        observed_value: 0.2,
        status: 'open',
        dedup_key: `audit-dedup-${randomUUID()}`,
        payload: { requests_total: 100 },
      },
    });
    assert.equal(auditAlert.status, 200, JSON.stringify(auditAlert.body));
    assert.equal(auditAlert.body.is_new, true);
    const internalAlerts = await http(app, {
      method: 'GET',
      url: '/v1/internal/monitoring/observer/alerts',
      token: observerToken,
    });
    assert.equal(internalAlerts.status, 200);
    assert.ok(internalAlerts.body.items.some((item: any) => item.id === auditAlert.body.id));
    const auditDelivery = await http(app, {
      method: 'POST',
      url: '/v1/internal/monitoring/observer/deliveries',
      token: observerToken,
      payload: { alert_id: auditAlert.body.id, channel: 'telegram', status: 'delivered', attempt: 1 },
    });
    assert.equal(auditDelivery.status, 200, JSON.stringify(auditDelivery.body));
    const auditRun = await http(app, {
      method: 'POST',
      url: '/v1/internal/monitoring/observer/runs',
      token: observerToken,
      payload: {
        trace_id: randomUUID(),
        started_at: new Date().toISOString(),
        finished_at: new Date().toISOString(),
        status: 'completed',
        payload: { fired: 0 },
      },
    });
    assert.equal(auditRun.status, 200, JSON.stringify(auditRun.body));

    const pending = await http(app, {
      method: 'GET',
      url: '/v1/internal/monitoring/observer/pending-reports',
      token: observerToken,
    });
    assert.equal(pending.status, 200);
    assert.ok(pending.body.items.some((item: any) => item.id === manual.body.report_id));

    const auditRows = await sqlRows<{ count: number }>(
      'SELECT count(*)::int AS count FROM monitoring_observer_runs WHERE trace_id = $1',
      [auditRun.body.trace_id],
    );
    assert.equal(auditRows[0]!.count, 1);

    const ownerAlerts = await http(app, { method: 'GET', url: '/v1/monitoring/alerts', token: ownerToken });
    assert.equal(ownerAlerts.status, 200);
    assert.ok(ownerAlerts.body.items.some((item: any) => item.id === auditAlert.body.id));
    const ownerReports = await http(app, { method: 'GET', url: '/v1/monitoring/reports', token: ownerToken });
    assert.equal(ownerReports.status, 200);
    assert.ok(ownerReports.body.items.some((item: any) => item.id === auditReport.body.id));
  },
);

test('S3 monitoring: degraded при недоступном Prometheus и rate limit agent token 429', { skip }, async (t) => {
  await resetDatabase();
  const previous = {
    MONITORING_AGENT_RATE_LIMIT_PER_MIN: process.env.MONITORING_AGENT_RATE_LIMIT_PER_MIN,
    PROMETHEUS_URL: process.env.PROMETHEUS_URL,
  };
  const runtime = await createRuntime({
    PROMETHEUS_URL: 'http://127.0.0.1:1',
    MONITORING_AGENT_RATE_LIMIT_PER_MIN: '2',
  });
  t.after(async () => {
    await runtime.close();
    for (const [key, value] of Object.entries(previous)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  });
  const app = runtime.app;
  const ownerToken = await login(app, TEST_OWNER);
  const agentToken = process.env.MONITORING_AGENT_TOKEN!;

  const summary = await http(app, {
    method: 'GET',
    url: `/v1/monitoring/summary?from=${encodeURIComponent(new Date(Date.now() - 3600_000).toISOString())}&to=${encodeURIComponent(
      new Date(Date.now() + 60_000).toISOString(),
    )}`,
    token: ownerToken,
  });
  assert.equal(summary.status, 200, JSON.stringify(summary.body));
  assert.equal(summary.body.sources.prometheus, 'unavailable');
  assert.equal(summary.body.sources.degraded, true, 'degraded явно отражён, а не нули без пометки');

  const first = await http(app, { method: 'GET', url: '/v1/monitoring/summary', token: agentToken });
  assert.equal(first.status, 200, JSON.stringify(first.body));
  const second = await http(app, { method: 'GET', url: '/v1/monitoring/summary', token: agentToken });
  assert.equal(second.status, 200);
  const third = await http(app, { method: 'GET', url: '/v1/monitoring/summary', token: agentToken });
  assert.equal(third.status, 429);
  assert.equal(third.body.error.code, 'MONITORING_RATE_LIMITED');
});
