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

const skip = !hasDatabase;
const FAST = { AI_RETRY_BASE_MS: '5', AI_MAX_ATTEMPTS: '2', FAKE_LLM_STAGE: 'idea' };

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
  assert.ok(events.some((e) => e.event === 'ai.response' && e.error_code === 'AI_TIMEOUT'));
  assert.ok(job.finished_at);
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
  assert.equal(job.usage.cost_usd, 0);
  assert.equal(events.filter((e) => e.event === 'ai.request').length, 0);
  assert.ok(events.some((e) => e.event === 'fallback.manual'));
});

test('суточный бюджет UTC: BUDGET_EXCEEDED scope=daily, AI-вызов не выполнен', { skip }, async (t) => {
  const runtime = await setup(
    { ...FAST, FAKE_LLM_MODE: 'success', AI_JOB_BUDGET_USD: '1000', AI_DAILY_BUDGET_USD: '0' },
    t,
  );
  const { job, events } = await createAndWait(runtime);
  assert.equal(job.status, 'failed');
  assert.equal(job.error.code, 'BUDGET_EXCEEDED');
  assert.equal(job.error.details.scope, 'daily');
  assert.equal(job.usage.cost_usd, 0);
  assert.equal(events.filter((e) => e.event === 'ai.request').length, 0);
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
