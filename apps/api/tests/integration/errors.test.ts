import test from 'node:test';
import assert from 'node:assert/strict';
import { Pool } from 'pg';
import {
  createJob,
  createRuntime,
  firstTemplateId,
  hasDatabase,
  http,
  login,
  resetDatabase,
  TEST_AUTHOR,
  TEST_OWNER,
  testDatabaseUrl,
  waitForJob,
} from '../support/harness';
import { sqlRows } from '../support/rag-fixtures';
import { LLM_CLIENT, LlmProviderError, type LlmClient } from '../../src/ai/llm.port';
import { JobPipelineService } from '../../src/jobs/job.pipeline';

const skip = !hasDatabase;
const FAST = { AI_RETRY_BASE_MS: '5', AI_MAX_ATTEMPTS: '2', FAKE_LLM_STAGE: 'idea' };

/** F-02: error.details содержит только безопасные allowlist-поля. */
const SAFE_DETAIL_KEYS = new Set([
  'stage',
  'attempt',
  'issues',
  'scope',
  'timeout_ms',
  'provider',
  'provider_code',
  'provider_type',
  'provider_status',
  'type',
  // Day 34 (TZ §2.9): время сброса бюджета и поля очереди/модели.
  'resets_at',
  'retry_after_sec',
  'queue_wait_ms',
  'model',
  'reason',
]);

function assertSafeErrorDetails(details: Record<string, unknown>, rawMarkers: string[] = []): void {
  for (const key of Object.keys(details)) {
    assert.ok(SAFE_DETAIL_KEYS.has(key), `неожиданный ключ error.details: ${key}`);
  }
  if (Array.isArray(details.issues)) {
    for (const issue of details.issues) {
      assert.deepEqual(
        Object.keys(issue as Record<string, unknown>).sort(),
        ['message', 'path'],
        'issue содержит только path/message',
      );
    }
  }
  const serialized = JSON.stringify(details);
  for (const forbidden of ['Верни строго один JSON-объект', 'JSON-схема', 'test-secret-', 'Bearer ', ...rawMarkers]) {
    assert.ok(!serialized.includes(forbidden), `error.details не должен содержать «${forbidden}»`);
  }
  assert.ok(!serialized.includes('"stack"'), 'error.details не должен содержать stack');
}

async function setup(overrides: NodeJS.ProcessEnv, t: { after(fn: () => Promise<void>): void }) {
  await resetDatabase();
  const runtime = await createRuntime(overrides);
  t.after(() => runtime.close());
  return runtime;
}

async function createAndWait(
  runtime: Awaited<ReturnType<typeof createRuntime>>,
  overrides: Record<string, unknown> = {},
) {
  const authorToken = await login(runtime.app, TEST_AUTHOR);
  const ownerToken = await login(runtime.app, TEST_OWNER);
  const templateId = await firstTemplateId(runtime.app, authorToken);
  const created = await createJob(runtime.app, authorToken, templateId, `err-${Date.now()}-${Math.random()}`, overrides);
  assert.equal(created.status, 202);
  const job = await waitForJob(runtime.app, authorToken, created.body.job_id, ['awaiting_selection', 'failed'], 20_000);
  const events = await http(runtime.app, {
    method: 'GET',
    url: `/v1/jobs/${created.body.job_id}/events`,
    token: ownerToken,
  });
  return { authorToken, ownerToken, templateId, job, events: events.body.items as any[], created };
}

test('транзиентная ошибка провайдера: retry, стоимость обеих попыток, успех', { skip }, async (t) => {
  const runtime = await setup(
    { ...FAST, FAKE_LLM_MODE: 'transient_provider_error', AI_MAX_ATTEMPTS: '2' },
    t,
  );
  const { job, events } = await createAndWait(runtime);
  assert.equal(job.status, 'awaiting_selection');
  assert.equal(events.filter((e) => e.event === 'ai.request').length, 2);
  assert.equal(events.filter((e) => e.event === 'retry.scheduled').length, 1);
  const responses = events.filter((e) => e.event === 'ai.response');
  assert.equal(responses.length, 2);
  assert.equal(responses[0].status, 'error');
  assert.equal(responses[0].error_code, 'AI_PROVIDER_ERROR');
  assert.equal(responses[1].status, 'ok');
  assert.ok(job.usage.cost_usd > 0);
  const costSum = responses.reduce((sum, e) => sum + (e.cost_usd ?? 0), 0);
  assert.ok(Math.abs(costSum - job.usage.cost_usd) < 1e-9, 'стоимость job = сумме всех AI-попыток');
  assert.equal(job.usage.prompt_tokens, 240);
});

test('provider_error: failed AI_PROVIDER_ERROR, fallback.manual, выбор в failed — 409, HTTP-валидация', { skip }, async (t) => {
  const runtime = await setup({ ...FAST, FAKE_LLM_MODE: 'provider_error' }, t);
  const authorToken = await login(runtime.app, TEST_AUTHOR);
  const ownerToken = await login(runtime.app, TEST_OWNER);
  const templateId = await firstTemplateId(runtime.app, authorToken);
  const created = await createJob(runtime.app, authorToken, templateId, 'provider-error-1');
  const job = await waitForJob(runtime.app, authorToken, created.body.job_id, ['failed', 'awaiting_selection']);
  assert.equal(job.status, 'failed');
  assert.equal(job.error.code, 'AI_PROVIDER_ERROR');
  assert.ok(job.error.message);
  assert.ok(job.finished_at);
  assert.equal(job.error.details.stage, 'idea');
  assert.equal(job.error.details.attempt, 2);
  assert.equal(job.error.details.provider, 'fake');
  assert.equal(job.error.details.provider_code, 'fake_error');
  assert.equal(job.error.details.provider_type, 'fake');
  assert.equal(job.error.details.provider_status, undefined);
  assertSafeErrorDetails(job.error.details);
  const events = await http(runtime.app, { method: 'GET', url: `/v1/jobs/${job.id}/events`, token: ownerToken });
  assert.equal(events.body.items.filter((e: any) => e.event === 'ai.request').length, 2);
  assert.equal(events.body.items.filter((e: any) => e.event === 'retry.scheduled').length, 1);
  assert.ok(events.body.items.some((e: any) => e.event === 'fallback.manual'));

  const select = await http(runtime.app, {
    method: 'POST',
    url: `/v1/jobs/${job.id}/select-idea`,
    token: authorToken,
    headers: { 'idempotency-key': 'select-failed-job' },
    payload: { idea_id: '77777777-7777-4777-8777-777777777777' },
  });
  assert.equal(select.status, 409);
  assert.equal(select.body.error.code, 'JOB_STATE_CONFLICT');
  const unchanged = await http(runtime.app, { method: 'GET', url: `/v1/jobs/${job.id}`, token: authorToken });
  assert.equal(unchanged.body.selected_idea_id, null);
  assert.equal(unchanged.body.status, 'failed');

  const badTemperature = await http(runtime.app, {
    method: 'POST',
    url: '/v1/jobs',
    token: authorToken,
    headers: { 'idempotency-key': 'bad-temp' },
    payload: {
      template_id: templateId,
      topic: 'Тема',
      settings: { temperature: 2 },
    },
  });
  assert.equal(badTemperature.status, 400);
  assert.equal(badTemperature.body.error.code, 'VALIDATION_ERROR');

  const unknownScale = await http(runtime.app, {
    method: 'POST',
    url: '/v1/jobs',
    token: authorToken,
    headers: { 'idempotency-key': 'bad-scale' },
    payload: {
      template_id: templateId,
      topic: 'Тема',
      settings: { unknown_scale: 1 },
    },
  });
  assert.equal(unknownScale.status, 400);
  assert.equal(unknownScale.body.error.code, 'VALIDATION_ERROR');

  const missingTemplate = await http(runtime.app, {
    method: 'POST',
    url: '/v1/jobs',
    token: authorToken,
    headers: { 'idempotency-key': 'bad-template' },
    payload: { template_id: '00000000-0000-4000-8000-00000000ffff', topic: 'Тема' },
  });
  assert.equal(missingTemplate.status, 404);
});

test('invalid_json: повторы по лимиту, failed AI_INVALID_OUTPUT, идеи не сохранены', { skip }, async (t) => {
  const runtime = await setup({ ...FAST, FAKE_LLM_MODE: 'invalid_json' }, t);
  const { job, events } = await createAndWait(runtime);
  assert.equal(job.status, 'failed');
  assert.equal(job.error.code, 'AI_INVALID_OUTPUT');
  assert.equal(job.error.details.stage, 'idea');
  assert.equal(job.error.details.attempt, 2);
  assert.ok(Array.isArray(job.error.details.issues) && job.error.details.issues.length > 0);
  assert.ok(
    job.error.details.issues.some(
      (issue: { path?: unknown; message?: unknown }) =>
        typeof issue.path === 'string' && typeof issue.message === 'string',
    ),
  );
  assertSafeErrorDetails(job.error.details, ['{"ideas": [']);
  assert.equal(job.ideas, undefined);
  assert.equal(events.filter((e) => e.event === 'ai.request').length, 2);
  assert.equal(events.filter((e) => e.event === 'retry.scheduled').length, 1);
  const validationEvents = events.filter((e) => e.event === 'validation.result');
  assert.equal(validationEvents.length, 2);
  assert.ok(validationEvents.every((e) => e.status === 'failed' && e.error_code === 'AI_INVALID_OUTPUT'));
  assert.ok(events.some((e) => e.event === 'fallback.manual'));
});

test('invariant_violation: валидный JSON с запрещённой формулировкой не становится результатом', { skip }, async (t) => {
  const runtime = await setup({ ...FAST, FAKE_LLM_MODE: 'invariant_violation', AI_MAX_ATTEMPTS: '1' }, t);
  const { job, events } = await createAndWait(runtime);
  assert.equal(job.status, 'failed');
  assert.equal(job.error.code, 'AI_INVALID_OUTPUT');
  assert.equal(job.error.details.stage, 'idea');
  assert.equal(job.error.details.attempt, 1);
  assert.ok(Array.isArray(job.error.details.issues) && job.error.details.issues.length > 0);
  assertSafeErrorDetails(job.error.details, ['таблетками']);
  assert.equal(job.ideas, undefined);
  assert.ok(events.some((e) => e.event === 'validation.result' && e.status === 'failed'));
  assert.ok(!JSON.stringify(job).includes('таблетками'), 'сырой ответ модели не попал в результат job');
});

test('timeout: failed AI_TIMEOUT, job не остаётся в processing', { skip }, async (t) => {
  const runtime = await setup(
    {
      ...FAST,
      FAKE_LLM_MODE: 'timeout',
      AI_STAGE_TIMEOUT_MS: '50',
      AI_MAX_ATTEMPTS: '1',
    },
    t,
  );
  const { job, events } = await createAndWait(runtime);
  assert.equal(job.status, 'failed');
  assert.equal(job.error.code, 'AI_TIMEOUT');
  assert.equal(job.error.details.stage, 'idea');
  assert.equal(job.error.details.attempt, 1);
  assert.equal(job.error.details.timeout_ms, 50);
  assert.equal(job.error.details.type, 'stage_timeout');
  assertSafeErrorDetails(job.error.details);
  assert.ok(events.some((e) => e.event === 'ai.response' && e.error_code === 'AI_TIMEOUT'));
  assert.ok(job.finished_at);
});

test('provider_error fallback: не-LlmProviderError -> provider_code=unexpected, без сырого message', { skip }, async (t) => {
  const runtime = await setup({ ...FAST, FAKE_LLM_MODE: 'success', AI_MAX_ATTEMPTS: '1' }, t);
  const llm = runtime.workerApp.get<LlmClient>(LLM_CLIENT);
  llm.complete = async () => {
    throw new Error('RAW_PROVIDER_BODY_SECRET');
  };
  const { job } = await createAndWait(runtime);
  assert.equal(job.status, 'failed');
  assert.equal(job.error.code, 'AI_PROVIDER_ERROR');
  assert.equal(job.error.message, 'AI-провайдер недоступен после всех попыток');
  assert.equal(job.error.details.stage, 'idea');
  assert.equal(job.error.details.attempt, 1);
  assert.equal(job.error.details.provider, 'fake');
  assert.equal(job.error.details.provider_code, 'unexpected');
  assert.equal(job.error.details.provider_type, 'unknown');
  assert.equal(job.error.details.provider_status, undefined);
  assertSafeErrorDetails(job.error.details, ['RAW_PROVIDER_BODY_SECRET']);
  assert.ok(!JSON.stringify(job.error).includes('RAW_PROVIDER_BODY_SECRET'), 'сырой message не попадает в error');
});

test('provider_error http: provider_status HTTP-код в details, тело/сообщение провайдера не сохраняются', { skip }, async (t) => {
  const runtime = await setup({ ...FAST, FAKE_LLM_MODE: 'success', AI_MAX_ATTEMPTS: '1' }, t);
  const llm = runtime.workerApp.get<LlmClient>(LLM_CLIENT);
  llm.complete = async () => {
    throw new LlmProviderError('RAW_PROVIDER_503_BODY', undefined, 'http_error', 'http', 503);
  };
  const { job } = await createAndWait(runtime);
  assert.equal(job.status, 'failed');
  assert.equal(job.error.code, 'AI_PROVIDER_ERROR');
  assert.equal(job.error.message, 'AI-провайдер недоступен после всех попыток');
  assert.equal(job.error.details.stage, 'idea');
  assert.equal(job.error.details.attempt, 1);
  assert.equal(job.error.details.provider, 'fake');
  assert.equal(job.error.details.provider_code, 'http_error');
  assert.equal(job.error.details.provider_type, 'http');
  assert.equal(job.error.details.provider_status, 503);
  assertSafeErrorDetails(job.error.details, ['RAW_PROVIDER_503_BODY']);
  assert.ok(!JSON.stringify(job.error).includes('RAW_PROVIDER_503_BODY'), 'сырое сообщение провайдера не попадает в error');
});

test('CTA-бан idea (F-02): failed AI_INVALID_OUTPUT, details.stage=idea/attempt/issues, сырой ответ не сохранён', { skip }, async (t) => {
  const runtime = await setup({ ...FAST, FAKE_LLM_MODE: 'success', AI_MAX_ATTEMPTS: '2' }, t);
  const llm = runtime.workerApp.get<LlmClient>(LLM_CLIENT);
  const originalComplete = llm.complete.bind(llm);
  llm.complete = async (request) => {
    const result = await originalComplete(request);
    if (request.stage !== 'idea') return result;
    const payload = JSON.parse(result.content) as { ideas: Array<{ summary: string }> };
    payload.ideas[0]!.summary = 'Сохраните видео и поделитесь с друзьями.';
    return { ...result, content: JSON.stringify(payload) };
  };
  const { job } = await createAndWait(runtime);
  assert.equal(job.status, 'failed');
  assert.equal(job.error.code, 'AI_INVALID_OUTPUT');
  assert.equal(job.error.details.stage, 'idea');
  assert.equal(job.error.details.attempt, 2);
  const issues = job.error.details.issues as Array<{ path: string; message: string }>;
  assert.ok(issues.some((issue) => issue.path === '/ideas/0/summary' && issue.message.includes('запрещённый призыв')));
  assert.ok(issues.some((issue) => issue.message.includes('сохраните') && issue.message.includes('поделитесь')));
  assertSafeErrorDetails(job.error.details, ['с друзьями']);
  assert.equal(job.ideas, undefined);
});

test('CTA-бан script (F-02): failed AI_INVALID_OUTPUT на script, details.stage=script/issues', { skip }, async (t) => {
  const runtime = await setup({ ...FAST, FAKE_LLM_MODE: 'success', AI_MAX_ATTEMPTS: '1' }, t);
  const llm = runtime.workerApp.get<LlmClient>(LLM_CLIENT);
  const originalComplete = llm.complete.bind(llm);
  llm.complete = async (request) => {
    const result = await originalComplete(request);
    if (request.stage !== 'script') return result;
    const payload = JSON.parse(result.content) as {
      variants: Array<{ slots: Array<{ slot_id: string; content: string }> }>;
    };
    payload.variants[0]!.slots[0]!.content = 'Сохрани это видео';
    return { ...result, content: JSON.stringify(payload) };
  };
  const authorToken = await login(runtime.app, TEST_AUTHOR);
  const templateId = await firstTemplateId(runtime.app, authorToken);
  const created = await createJob(runtime.app, authorToken, templateId, `cta-script-${Date.now()}`);
  assert.equal(created.status, 202);
  const jobId = created.body.job_id as string;
  const awaiting = await waitForJob(runtime.app, authorToken, jobId, ['awaiting_selection', 'failed']);
  assert.equal(awaiting.status, 'awaiting_selection');
  const select = await http(runtime.app, {
    method: 'POST',
    url: `/v1/jobs/${jobId}/select-idea`,
    token: authorToken,
    headers: { 'idempotency-key': `cta-script-select-${Date.now()}` },
    payload: { idea_id: awaiting.ideas[0].idea_id },
  });
  assert.equal(select.status, 202);
  const job = await waitForJob(runtime.app, authorToken, jobId, ['failed', 'awaiting_script']);
  assert.equal(job.status, 'failed');
  assert.equal(job.error.code, 'AI_INVALID_OUTPUT');
  assert.equal(job.error.details.stage, 'script');
  assert.equal(job.error.details.attempt, 1);
  const issues = job.error.details.issues as Array<{ path: string; message: string }>;
  assert.ok(
    issues.some((issue) => issue.path.startsWith('/variants/0/slots/') && issue.message.includes('сохрани')),
  );
  assertSafeErrorDetails(job.error.details, ['Сохрани это видео']);
  assert.equal(job.script_variants, undefined);
  assert.equal(job.script, undefined);
});

test('бюджет job: BUDGET_EXCEEDED scope=job, AI-вызов не выполнен', { skip }, async (t) => {
  const runtime = await setup(
    { ...FAST, FAKE_LLM_MODE: 'success', AI_JOB_BUDGET_USD: '0', AI_DAILY_BUDGET_USD: '1000' },
    t,
  );
  const { job, events } = await createAndWait(runtime);
  assert.equal(job.status, 'failed');
  assert.equal(job.error.code, 'BUDGET_EXCEEDED');
  assert.equal(job.error.details.scope, 'job');
  assert.equal(job.error.details.stage, 'idea');
  assert.equal(job.error.details.attempt, 1);
  assertSafeErrorDetails(job.error.details);
  assert.equal(job.usage.cost_usd, 0);
  assert.equal(events.filter((e) => e.event === 'ai.request').length, 0);
  assert.ok(events.some((e) => e.event === 'fallback.manual'));
});

test('суточный бюджет UTC: 429 BUDGET_EXCEEDED до создания job (Day 34, TZ FR-D34-24), AI-вызов не выполнен', { skip }, async (t) => {
  const runtime = await setup(
    { ...FAST, FAKE_LLM_MODE: 'success', AI_JOB_BUDGET_USD: '1000', AI_DAILY_BUDGET_USD: '0' },
    t,
  );
  const authorToken = await login(runtime.app, TEST_AUTHOR);
  const templateId = await firstTemplateId(runtime.app, authorToken);
  // Day 34: проверка дневного бюджета — до создания job: 429 BUDGET_EXCEEDED с
  // временем сброса 00:00 UTC, job/job.created не создаются.
  const created = await createJob(runtime.app, authorToken, templateId, `daily-budget-${Date.now()}`);
  assert.equal(created.status, 429, JSON.stringify(created.body));
  assert.equal(created.body.error.code, 'BUDGET_EXCEEDED');
  assert.equal(created.body.error.details.scope, 'daily');
  assert.match(created.body.error.details.resets_at, /T00:00:00\.000Z$/);
  assert.ok(created.body.error.details.retry_after_sec > 0);
  assert.ok(created.headers['retry-after'], 'Retry-After заголовок');
  assert.ok(created.body.error.message.includes('00:00 UTC'));
  assert.ok(created.body.error.trace_id);
  assert.equal((await sqlRows(`SELECT id FROM jobs`)).length, 0, 'job не создан');
  assert.equal(
    (await sqlRows(`SELECT id FROM job_events WHERE event = 'job.created'`)).length,
    0,
    'job.created не создан',
  );
});

test('WORKER_ERROR: безопасный type/stage в error_details, сырой message/stack не сохраняются', { skip }, async (t) => {
  const runtime = await setup({ ...FAST, FAKE_LLM_MODE: 'success', AI_MAX_ATTEMPTS: '1' }, t);
  const authorToken = await login(runtime.app, TEST_AUTHOR);
  const templateId = await firstTemplateId(runtime.app, authorToken);
  const created = await createJob(runtime.app, authorToken, templateId, `worker-error-${Date.now()}`);
  assert.equal(created.status, 202);
  const jobId = created.body.job_id as string;
  const traceId = created.body.trace_id as string;
  const awaiting = await waitForJob(runtime.app, authorToken, jobId, ['awaiting_selection', 'failed']);
  assert.equal(awaiting.status, 'awaiting_selection');

  // Детерминированно: job снова queued без идей, а версия строки шаблона
  // разошлась со снимком job (снимок job неизменяем, поэтому меняем шаблон).
  await sqlRows('DELETE FROM job_ideas WHERE job_id = $1', [jobId]);
  await sqlRows("UPDATE templates SET version = 'v999999' WHERE id = $1", [templateId]);
  await sqlRows(
    `UPDATE jobs
        SET status = 'queued', error_code = NULL,
            error_message = NULL, error_details = NULL, awaiting_selection_at = NULL,
            started_at = NULL, finished_at = NULL, updated_at = now()
      WHERE id = $1`,
    [jobId],
  );
  const pipeline = runtime.workerApp.get(JobPipelineService);
  await pipeline.processQueueMessage({ jobId, traceId, stage: 'idea' });

  const job = await waitForJob(runtime.app, authorToken, jobId, ['failed', 'awaiting_selection']);
  assert.equal(job.status, 'failed');
  assert.equal(job.error.code, 'WORKER_ERROR');
  assert.equal(job.error.message, 'Шаблон job не совпадает со снимком версии');
  assert.equal(job.error.details.type, 'template_snapshot_mismatch');
  assert.equal(job.error.details.stage, 'idea');
  assert.equal(job.error.details.attempt, undefined);
  assertSafeErrorDetails(job.error.details);
  assert.ok(
    !JSON.stringify(job.error.details).includes('Шаблон job не совпадает'),
    'статический message не копируется в details и не заменяет allowlist',
  );
});

test('рестарт worker: job в processing возвращается в очередь и завершается', { skip }, async (t) => {
  await resetDatabase();
  const runtime1 = await createRuntime({ ...FAST, FAKE_LLM_MODE: 'provider_error', AI_MAX_ATTEMPTS: '1' });
  const authorToken = await login(runtime1.app, TEST_AUTHOR);
  const templateId = await firstTemplateId(runtime1.app, authorToken);
  const created = await createJob(runtime1.app, authorToken, templateId, 'restart-processing');
  const failed = await waitForJob(runtime1.app, authorToken, created.body.job_id, ['failed', 'awaiting_selection']);
  assert.equal(failed.status, 'failed');
  const jobId = created.body.job_id as string;
  await runtime1.close();

  // Имитируем падение worker в processing: сбрасываем failed-поля и ставим processing.
  const pool = new Pool({ connectionString: testDatabaseUrl(), max: 1 });
  try {
    await pool.query(
      `UPDATE jobs SET status = 'processing', error_code = NULL, error_message = NULL,
         error_details = NULL, finished_at = NULL, updated_at = now() - interval '1 hour'
       WHERE id = $1`,
      [jobId],
    );
  } finally {
    await pool.end();
  }

  const runtime2 = await createRuntime({ ...FAST, FAKE_LLM_MODE: 'success', AI_MAX_ATTEMPTS: '1' });
  t.after(() => runtime2.close());
  const token2 = await login(runtime2.app, TEST_AUTHOR);
  const recovered = await waitForJob(runtime2.app, token2, jobId, ['awaiting_selection', 'failed', 'succeeded'], 20_000);
  assert.equal(recovered.status, 'awaiting_selection');
  assert.ok(recovered.ideas.length >= 1);
});
