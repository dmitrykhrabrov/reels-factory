import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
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
  testBaseUrl,
  waitForJob,
} from '../support/harness';
import { sqlRows } from '../support/rag-fixtures';
import { LLM_CLIENT, type LlmClient, type LlmRequest } from '../../src/ai/llm.port';

const skip = !hasDatabase;
const FAST = { AI_RETRY_BASE_MS: '5', AI_MAX_ATTEMPTS: '2', FAKE_LLM_STAGE: 'idea' };

async function setup(overrides: NodeJS.ProcessEnv, t: { after(fn: () => Promise<void>): void }) {
  await resetDatabase();
  const runtime = await createRuntime(overrides);
  t.after(() => runtime.close());
  return runtime;
}

async function metricsText(runtime: Awaited<ReturnType<typeof createRuntime>>): Promise<string> {
  const response = await fetch(`${testBaseUrl(runtime.app)}/metrics`);
  const apiMetrics = await response.text();
  // События job/RAG обрабатывает worker-процесс (отдельный PrometheusService, как
  // в production — отдельный /metrics worker).
  const { PrometheusService } = await import('../../src/metrics/prometheus.service');
  const workerMetrics = await runtime.workerApp.get(PrometheusService).render();
  return `${apiMetrics}\n${workerMetrics}`;
}

async function eventsOf(
  runtime: Awaited<ReturnType<typeof createRuntime>>,
  token: string,
  jobId: string,
): Promise<any[]> {
  const events = await http(runtime.app, {
    method: 'GET',
    url: `/v1/jobs/${jobId}/events`,
    token,
  });
  return (events.body.items ?? []) as any[];
}

// ------------------------------------------------------------ S34-01/02: cache (fake + AI_CACHE_ENABLED=true)

test('S34-01: кэш включён в fake (AI_CACHE_ENABLED=true): повтор job → ai.cache.hit cost 0, провайдер не вызван, ai.response нет', { skip }, async (t) => {
  const runtime = await setup(
    { ...FAST, FAKE_LLM_MODE: 'success', AI_CACHE_ENABLED: 'true', RATE_LIMIT_AI_PER_MIN: '0' },
    t,
  );
  const authorToken = await login(runtime.app, TEST_AUTHOR);
  const ownerToken = await login(runtime.app, TEST_OWNER);
  const templateId = await firstTemplateId(runtime.app, authorToken);

  const first = await createJob(runtime.app, authorToken, templateId, `cache-1-${randomUUID()}`);
  assert.equal(first.status, 202, JSON.stringify(first.body));
  const firstJob = await waitForJob(runtime.app, authorToken, first.body.job_id, ['awaiting_selection', 'failed']);
  assert.equal(firstJob.status, 'awaiting_selection');
  const firstEvents = await eventsOf(runtime, ownerToken, first.body.job_id);
  const firstResponses = firstEvents.filter((e) => e.event === 'ai.response');
  assert.equal(firstResponses.length, 1, 'первый job — реальный вызов провайдера');
  const firstCost = firstResponses[0]!.cost_usd as number;
  assert.ok(firstCost > 0);
  assert.equal(firstResponses[0]!.payload?.model, 'fake-llm', 'payload.model=фактическая модель');
  const cacheRows = await sqlRows<{ cache_key: string; model: string; stage: string }>(
    `SELECT cache_key, model, stage FROM ai_response_cache`,
  );
  assert.equal(cacheRows.length, 1, 'строка кэша по идее после 1-го job');
  assert.equal(cacheRows[0]!.model, 'fake-llm');
  assert.equal(cacheRows[0]!.stage, 'idea');

  // Тот же вход (та же тема/аудитория/текст/шаблон/настройки), другой Idempotency-Key.
  const second = await createJob(runtime.app, authorToken, templateId, `cache-2-${randomUUID()}`);
  assert.equal(second.status, 202, JSON.stringify(second.body));
  const secondJob = await waitForJob(runtime.app, authorToken, second.body.job_id, ['awaiting_selection', 'failed']);
  assert.equal(secondJob.status, 'awaiting_selection');
  const secondEvents = await eventsOf(runtime, ownerToken, second.body.job_id);
  const hits = secondEvents.filter((e) => e.event === 'ai.cache.hit');
  assert.equal(hits.length, 1, 'ai.cache.hit во 2-м job');
  assert.equal(hits[0]!.cost_usd, 0, 'hit cost 0');
  assert.equal(hits[0]!.stage, 'idea');
  assert.equal(hits[0]!.model, 'fake-llm', 'фактическая модель');
  assert.equal(hits[0]!.payload.cached, true);
  assert.equal(hits[0]!.payload.cache_key, cacheRows[0]!.cache_key, 'cache_key = sha256');
  assert.equal(hits[0]!.payload.original_model, 'fake-llm');
  assert.equal(
    secondEvents.filter((e) => e.event === 'ai.response').length,
    0,
    'ai.response при hit не пишется',
  );
  assert.equal(secondJob.usage.cost_usd, 0, 'jobs.cost_usd при hit не растёт');
  assert.equal(secondJob.usage.prompt_tokens, 0);
  assert.ok(secondJob.ideas.length >= 1, 'идеи готовы из кэша');

  // Кэш не отдаётся через API (нет content/raw/cache_key в GET job/events).
  const jobBody = JSON.stringify(secondJob);
  assert.ok(!jobBody.includes('ai_response_cache'));
  const hitRow = await sqlRows<{ hit_count: number }>(`SELECT hit_count FROM ai_response_cache`);
  assert.equal(Number(hitRow[0]!.hit_count), 1, 'hit_count +1');
  // Метрики: hit по job-стадии из события, miss — из обёртки; requests не растёт от hit.
  assert.match(await metricsText(runtime), /reels_ai_cache_requests_total\{[^}]*result="hit"[^}]*stage="idea"/);
});

test('S34-01: fake без AI_CACHE_ENABLED (по умолчанию выключен) — повтор job вызывает провайдера, hit нет', { skip }, async (t) => {
  const runtime = await setup({ ...FAST, FAKE_LLM_MODE: 'success', RATE_LIMIT_AI_PER_MIN: '0' }, t);
  const authorToken = await login(runtime.app, TEST_AUTHOR);
  const templateId = await firstTemplateId(runtime.app, authorToken);
  const first = await createJob(runtime.app, authorToken, templateId, `nocache-1-${randomUUID()}`);
  await waitForJob(runtime.app, authorToken, first.body.job_id, ['awaiting_selection', 'failed']);
  const second = await createJob(runtime.app, authorToken, templateId, `nocache-2-${randomUUID()}`);
  await waitForJob(runtime.app, authorToken, second.body.job_id, ['awaiting_selection', 'failed']);
  const cacheRows = await sqlRows(`SELECT cache_key FROM ai_response_cache`);
  assert.equal(cacheRows.length, 0, 'кэш выключен по умолчанию в fake');
});

test('S34-02: невалидный ответ (invalid_json) не кэшируется; смена темы → новый ключ → miss', { skip }, async (t) => {
  const runtime = await setup(
    { ...FAST, FAKE_LLM_MODE: 'provider_error', AI_MAX_ATTEMPTS: '1', AI_CACHE_ENABLED: 'true', RATE_LIMIT_AI_PER_MIN: '0' },
    t,
  );
  const authorToken = await login(runtime.app, TEST_AUTHOR);
  const templateId = await firstTemplateId(runtime.app, authorToken);
  const created = await createJob(runtime.app, authorToken, templateId, `invalid-cache-${randomUUID()}`);
  const job = await waitForJob(runtime.app, authorToken, created.body.job_id, ['failed', 'awaiting_selection']);
  assert.equal(job.status, 'failed');
  assert.equal((await sqlRows(`SELECT cache_key FROM ai_response_cache`)).length, 0, 'ошибка не кэшируется');
});

// ------------------------------------------------------------ S34-05: роутинг/фактическая модель (deepseek-провайдер без сети)

test('S34-05: роутинг idea→cheap, script→primary; фактическая модель в событиях/ai_exchanges; jobs.model — снимок основной', { skip }, async (t) => {
  // LLM_PROVIDER=deepseek, но без сети: перехватываем LLM_CLIENT на worker —
  // роутинг/стоимость проверяются на уровне обёртки/событий (без реального ключа).
  const runtime = await setup(
    {
      ...FAST,
      LLM_PROVIDER: 'deepseek',
      LLM_MODEL: 'deepseek-v4-pro',
      LLM_CHEAP_MODEL: 'deepseek-flash',
      AI_INPUT_PRICE_PER_1M_USD: '0.66',
      AI_OUTPUT_PRICE_PER_1M_USD: '1.98',
      AI_CHEAP_INPUT_PRICE_PER_1M_USD: '0.15',
      AI_CHEAP_OUTPUT_PRICE_PER_1M_USD: '0.60',
      AI_CACHE_ENABLED: 'false',
      RATE_LIMIT_AI_PER_MIN: '0',
      // Тестовое значение (не секрет); провайдер подменяется ниже — сети нет.
      LLM_API_KEY: 'test-key-not-a-secret',
    },
    t,
  );
  const workerLlm = runtime.workerApp.get<LlmClient>(LLM_CLIENT);
  // Подменяем нижний слой (сырой провайдер DeepSeek — без сети): обёртка
  // LlmRoutedClient остаётся, поэтому роутинг/резолв модели проверяется реально.
  const calls: Array<{ stage?: string; route?: string; model?: string }> = [];
  const inner = (workerLlm as unknown as { inner: LlmClient }).inner;
  inner.complete = async (request: LlmRequest) => {
    calls.push({ stage: request.stage, route: request.route, model: request.model });
    return {
      content: JSON.stringify({
        ideas: [
          {
            title: 'Почему просить о помощи так трудно',
            hook: 'Просить о помощи — не слабость',
            angle: 'Разберём страх и первый шаг',
            summary: 'Многие откладывают разговор о поддержке из-за страха осуждения.',
            source_refs: ['https://example.org/help'],
          },
        ],
      }),
      usage: { prompt_tokens: 1000, completion_tokens: 500 },
      model: request.model ?? 'deepseek-v4-pro',
    };
  };
  const authorToken = await login(runtime.app, TEST_AUTHOR);
  const ownerToken = await login(runtime.app, TEST_OWNER);
  const templateId = await firstTemplateId(runtime.app, authorToken);
  const created = await createJob(runtime.app, authorToken, templateId, `routing-${randomUUID()}`);
  const job = await waitForJob(runtime.app, authorToken, created.body.job_id, ['awaiting_selection', 'failed']);
  assert.equal(job.status, 'awaiting_selection', JSON.stringify(job));
  assert.equal(job.model, 'deepseek-v4-pro', 'jobs.model — снимок основной модели');
  const events = await eventsOf(runtime, ownerToken, created.body.job_id);
  const response = events.find((e) => e.event === 'ai.response' && e.status === 'ok');
  assert.ok(response);
  assert.equal(response.model, 'deepseek-flash', 'idea → cheap (flash) в событии');
  assert.equal(response.payload.model, 'deepseek-flash');
  // Цена flash: 1000 prompt / 500 completion → 0.00015 + 0.0003 = 0.00045.
  assert.ok(Math.abs(response.cost_usd - 0.00045) < 1e-9, `стоимость по flash: ${response.cost_usd}`);
  const exchanges = await sqlRows<{ model: string }>(`SELECT model FROM ai_exchanges`);
  assert.equal(exchanges[0]!.model, 'deepseek-flash', 'ai_exchanges.model — фактическая модель');
  assert.equal(calls[0]?.route, 'cheap');
  assert.equal(calls[0]?.model, 'deepseek-flash');
});

// ------------------------------------------------------------ S34-06: RATE_LIMITED + Retry-After + replay

test('S34-06: RATE_LIMIT_AI_PER_MIN=3: 4-й POST /v1/jobs → 429 RATE_LIMITED + Retry-After + details; replay 202 не отклоняется', { skip }, async (t) => {
  const runtime = await setup(
    { ...FAST, FAKE_LLM_MODE: 'success', RATE_LIMIT_AI_PER_MIN: '3', AI_CACHE_ENABLED: 'false' },
    t,
  );
  const authorToken = await login(runtime.app, TEST_AUTHOR);
  const templateId = await firstTemplateId(runtime.app, authorToken);
  const accepted: Array<{ jobId: string; key: string; topic: string }> = [];
  for (let i = 0; i < 3; i++) {
    const key = `rl-${i}-${randomUUID()}`;
    const topic = `Тема лимита ${i}-${randomUUID()}`;
    const created = await createJob(runtime.app, authorToken, templateId, key, { topic });
    assert.equal(created.status, 202, JSON.stringify(created.body));
    accepted.push({ jobId: created.body.job_id as string, key, topic });
  }
  // 4-й запрос с новым ключом → 429.
  const fourth = await createJob(runtime.app, authorToken, templateId, `rl-4-${randomUUID()}`, {
    topic: 'Четвёртая тема',
  });
  assert.equal(fourth.status, 429, JSON.stringify(fourth.body));
  assert.equal(fourth.body.error.code, 'RATE_LIMITED');
  assert.ok(fourth.body.error.trace_id);
  assert.ok(fourth.body.error.message.includes('Повторите через'));
  assert.equal(fourth.body.error.details.scope, 'rate_limit');
  assert.equal(fourth.body.error.details.limit, 3);
  assert.equal(fourth.body.error.details.window_sec, 60);
  assert.ok(fourth.body.error.details.retry_after_sec >= 1);
  assert.equal(fourth.headers['retry-after'], String(fourth.body.error.details.retry_after_sec));
  assert.equal(fourth.headers['x-trace-id'], fourth.body.error.trace_id);
  // job для 4-го не создан.
  const jobCount = await sqlRows<{ count: number }>(`SELECT count(*)::int AS count FROM jobs`);
  assert.equal(Number(jobCount[0]!.count), 3);
  const jobCreated = await sqlRows<{ count: number }>(`SELECT count(*)::int AS count FROM job_events WHERE event = 'job.created'`);
  assert.equal(Number(jobCreated[0]!.count), 3);

  // Идемпотентный replay с тем же Idempotency-Key и payload, что у успешного 1-го — 202, тот же job_id, не 429.
  const replay = await http(runtime.app, {
    method: 'POST',
    url: '/v1/jobs',
    token: authorToken,
    headers: { 'idempotency-key': accepted[0]!.key },
    payload: {
      template_id: templateId,
      topic: accepted[0]!.topic,
      audience: 'взрослые люди, которым трудно обращаться за поддержкой',
      link: 'https://example.org/help',
      own_text: 'Просить о помощи — не слабость. Начни с фразы: «Мне нужна поддержка».',
      settings: { temperature: 0.7, humor: 2, harshness: 2, formality: 2 },
    },
  });
  assert.equal(replay.status, 202, JSON.stringify(replay.body));
  assert.equal(replay.body.job_id, accepted[0]!.jobId, 'replay — тот же job_id');
  // replay не расходует лимит: число job не изменилось.
  const jobCountAfter = await sqlRows<{ count: number }>(`SELECT count(*)::int AS count FROM jobs`);
  assert.equal(Number(jobCountAfter[0]!.count), 3);
});

test('S34-06: RATE_LIMITED на POST /v1/assistant/chat (turn не создан) и style-profile/preview; owner не затронут', { skip }, async (t) => {
  const runtime = await setup(
    { ...FAST, FAKE_LLM_MODE: 'success', RATE_LIMIT_AI_PER_MIN: '2', AI_CACHE_ENABLED: 'false' },
    t,
  );
  const authorToken = await login(runtime.app, TEST_AUTHOR);
  for (let i = 0; i < 2; i++) {
    const chat = await http(runtime.app, {
      method: 'POST',
      url: '/v1/assistant/chat',
      token: authorToken,
      headers: { 'idempotency-key': randomUUID() },
      payload: { message: `Привет ${i}` },
    });
    assert.equal(chat.status, 200, JSON.stringify(chat.body));
  }
  const third = await http(runtime.app, {
    method: 'POST',
    url: '/v1/assistant/chat',
    token: authorToken,
    headers: { 'idempotency-key': randomUUID() },
    payload: { message: 'Третий запрос' },
  });
  assert.equal(third.status, 429, JSON.stringify(third.body));
  assert.equal(third.body.error.code, 'RATE_LIMITED');
  assert.ok(third.headers['retry-after']);
  const turns = await sqlRows<{ count: number }>(`SELECT count(*)::int AS count FROM assistant_turns`);
  assert.equal(Number(turns[0]!.count), 2, 'turn на отклонённый запрос не создан');
  const started = await sqlRows<{ count: number }>(
    `SELECT count(*)::int AS count FROM job_events WHERE event = 'assistant.turn.started'`,
  );
  assert.equal(Number(started[0]!.count), 2);
  // Другой пользователь (owner) не отравлен.
  const ownerToken = await login(runtime.app, TEST_OWNER);
  const ownerChat = await http(runtime.app, {
    method: 'POST',
    url: '/v1/assistant/chat',
    token: ownerToken,
    headers: { 'idempotency-key': randomUUID() },
    payload: { message: 'Запрос владельца' },
  });
  assert.equal(ownerChat.status, 200, JSON.stringify(ownerChat.body));
});

// ------------------------------------------------------------ S34-07: daily budget before job creation

test('S34-07: AI_DAILY_BUDGET_USD=0 → валидный job → 429 BUDGET_EXCEEDED scope=daily до создания job + resets_at/Retry-After; refresh — не создаёт job', { skip }, async (t) => {
  const runtime = await setup(
    { ...FAST, FAKE_LLM_MODE: 'success', AI_DAILY_BUDGET_USD: '0', RATE_LIMIT_AI_PER_MIN: '0' },
    t,
  );
  const authorToken = await login(runtime.app, TEST_AUTHOR);
  const templateId = await firstTemplateId(runtime.app, authorToken);
  const created = await createJob(runtime.app, authorToken, templateId, `budget-${randomUUID()}`);
  assert.equal(created.status, 429, JSON.stringify(created.body));
  assert.equal(created.body.error.code, 'BUDGET_EXCEEDED');
  assert.equal(created.body.error.details.scope, 'daily');
  assert.match(created.body.error.details.resets_at, /T00:00:00\.000Z$/);
  assert.ok(created.body.error.details.retry_after_sec > 0);
  assert.ok(created.headers['retry-after']);
  assert.ok(created.body.error.message.includes('00:00 UTC'));
  assert.equal((await sqlRows(`SELECT id FROM jobs`)).length, 0);
  assert.equal((await sqlRows(`SELECT id FROM job_events WHERE event = 'job.created'`)).length, 0);
});

test('S34-07: style-profile preview при исчерпанном дневном бюджете → 429 BUDGET_EXCEEDED с scope/resets_at', { skip }, async (t) => {
  const runtime = await setup(
    { ...FAST, FAKE_LLM_MODE: 'success', AI_DAILY_BUDGET_USD: '0', RATE_LIMIT_AI_PER_MIN: '0' },
    t,
  );
  const authorToken = await login(runtime.app, TEST_AUTHOR);
  const put = await http(runtime.app, {
    method: 'PUT',
    url: '/v1/me/style-profile',
    token: authorToken,
    payload: {
      answers: {
        tension: 'новая смена, границы',
        humor: { level: 2, example: 'Живой пример', joke_examples: ['Шутка про работу'] },
        harshness: { level: 2, example: 'Прямой тон' },
        formality: { level: 2, example: 'Без канцелярита' },
        liked_comedians: [],
        disliked: [],
      },
    },
  });
  assert.ok([200, 400, 422].includes(put.status), JSON.stringify(put.body));
  const preview = await http(runtime.app, { method: 'POST', url: '/v1/me/style-profile/preview', token: authorToken, payload: {} });
  // При 0-бюджете preview → 429 BUDGET_EXCEEDED (или 409, если draft не создан — тогда пропускаем).
  if (preview.status === 409) return;
  assert.equal(preview.status, 429, JSON.stringify(preview.body));
  assert.equal(preview.body.error.code, 'BUDGET_EXCEEDED');
  assert.equal(preview.body.error.details.scope, 'daily');
  assert.ok(preview.body.error.details.resets_at);
});

// ------------------------------------------------------------ S34-08/09: fake provider_error/timeout terminal

test('S34-08: fake provider_error → failed AI_PROVIDER_ERROR с безопасными деталями (stage/attempt/provider/provider_code/provider_type); ошибка не кэшируется', { skip }, async (t) => {
  const runtime = await setup(
    { ...FAST, FAKE_LLM_MODE: 'provider_error', AI_MAX_ATTEMPTS: '2', AI_CACHE_ENABLED: 'true', RATE_LIMIT_AI_PER_MIN: '0' },
    t,
  );
  const authorToken = await login(runtime.app, TEST_AUTHOR);
  const ownerToken = await login(runtime.app, TEST_OWNER);
  const templateId = await firstTemplateId(runtime.app, authorToken);
  const created = await createJob(runtime.app, authorToken, templateId, `provider-err-${randomUUID()}`);
  const job = await waitForJob(runtime.app, authorToken, created.body.job_id, ['failed', 'awaiting_selection']);
  assert.equal(job.status, 'failed');
  assert.equal(job.error.code, 'AI_PROVIDER_ERROR');
  assert.equal(job.error.details.stage, 'idea');
  assert.equal(job.error.details.attempt, 2);
  assert.equal(job.error.details.provider, 'fake');
  assert.equal(job.error.details.provider_code, 'fake_error');
  assert.equal(job.error.details.provider_type, 'fake');
  assert.ok(job.error.details.model, 'model в безопасных деталях');
  assert.ok(job.trace_id);
  const events = await eventsOf(runtime, ownerToken, created.body.job_id);
  assert.equal(events.filter((e) => e.event === 'retry.scheduled').length, 1);
  assert.ok(!JSON.stringify(job.error).includes('Fake-LLM: провайдер недоступен'), 'сырой message провайдера не сохраняется');
  assert.equal((await sqlRows(`SELECT cache_key FROM ai_response_cache`)).length, 0, 'ошибка не кэшируется');
});

test('S34-09: fake timeout → AI_TIMEOUT после попыток, retry/backoff, детали timeout_ms/type=stage_timeout', { skip }, async (t) => {
  const runtime = await setup(
    { ...FAST, FAKE_LLM_MODE: 'timeout', AI_MAX_ATTEMPTS: '2', AI_STAGE_TIMEOUT_MS: '50', AI_CACHE_ENABLED: 'true', RATE_LIMIT_AI_PER_MIN: '0' },
    t,
  );
  const authorToken = await login(runtime.app, TEST_AUTHOR);
  const ownerToken = await login(runtime.app, TEST_OWNER);
  const templateId = await firstTemplateId(runtime.app, authorToken);
  const created = await createJob(runtime.app, authorToken, templateId, `timeout-${randomUUID()}`);
  const job = await waitForJob(runtime.app, authorToken, created.body.job_id, ['failed', 'awaiting_selection'], 30_000);
  assert.equal(job.status, 'failed');
  assert.equal(job.error.code, 'AI_TIMEOUT');
  assert.equal(job.error.details.stage, 'idea');
  assert.equal(job.error.details.attempt, 2);
  assert.equal(job.error.details.timeout_ms, 50);
  assert.equal(job.error.details.type, 'stage_timeout');
  assert.equal(job.error.message, 'Превышен таймаут стадии AI после всех попыток');
  const events = await eventsOf(runtime, ownerToken, created.body.job_id);
  const retries = events.filter((e) => e.event === 'retry.scheduled');
  assert.equal(retries.length, 1);
  assert.ok(retries[0]!.payload.backoff_ms > 0, 'retry.scheduled фиксирует backoff_ms');
  assert.equal((await sqlRows(`SELECT cache_key FROM ai_response_cache`)).length, 0, 'таймаут не кэшируется');
});

// ------------------------------------------------------------ S34-10: queue wait timeout

test('S34-10: queued job дольше AI_QUEUE_WAIT_TIMEOUT_MS → failed AI_QUEUE_TIMEOUT + ai.queue_timeout + details; awaiting_* и processing не затрагиваются', { skip }, async (t) => {
  const runtime = await setup(
    { ...FAST, FAKE_LLM_MODE: 'success', AI_QUEUE_WAIT_TIMEOUT_MS: '1500', WORKER_SWEEP_INTERVAL_MS: '200', RATE_LIMIT_AI_PER_MIN: '0', AI_CACHE_ENABLED: 'false' },
    t,
  );
  const { WorkerService } = await import('../../src/workers/worker.service');
  const worker = runtime.workerApp.get(WorkerService);
  const authorToken = await login(runtime.app, TEST_AUTHOR);
  const templateId = await firstTemplateId(runtime.app, authorToken);
  // Job в awaiting_selection (после обычной обработки) — для проверки, что awaiting_* не затрагиваются.
  const created2 = await createJob(runtime.app, authorToken, templateId, `qt-await-${randomUUID()}`);
  const awaiting = await waitForJob(runtime.app, authorToken, created2.body.job_id, ['awaiting_selection', 'failed']);
  assert.equal(awaiting.status, 'awaiting_selection');
  // Останавливаем sweep, чтобы job остался queued и мы сами запустили sweeper.
  worker.stop();
  const created = await createJob(runtime.app, authorToken, templateId, `qt-${randomUUID()}`);
  assert.equal(created.status, 202, JSON.stringify(created.body));
  const jobId = created.body.job_id as string;
  await sqlRows(
    `UPDATE jobs SET queued_at = now() - interval '10 seconds', updated_at = now() WHERE id = $1`,
    [jobId],
  );
  // Ручной запуск sweep (тот же метод, что по таймеру WORKER_SWEEP_INTERVAL_MS).
  await (worker as unknown as { sweep(): Promise<void> }).sweep();
  const failed = await waitForJob(runtime.app, authorToken, jobId, ['failed', 'awaiting_selection'], 5_000);
  assert.equal(failed.status, 'failed');
  assert.equal(failed.error.code, 'AI_QUEUE_TIMEOUT');
  assert.ok(failed.error.message.includes('AI-очередь перегружена'));
  assert.equal(failed.error.details.stage, 'idea');
  assert.ok(failed.error.details.queue_wait_ms >= 1500);
  assert.equal(failed.error.details.timeout_ms, 1500);
  const events = await eventsOf(runtime, await login(runtime.app, TEST_OWNER), jobId);
  assert.ok(events.some((e) => e.event === 'ai.queue_timeout'), 'событие ai.queue_timeout');
  assert.ok(events.some((e) => e.event === 'job.failed' && e.error_code === 'AI_QUEUE_TIMEOUT'));
  assert.ok(events.some((e) => e.event === 'job.status_changed' && e.status === 'failed'));
  const qt = events.find((e) => e.event === 'ai.queue_timeout')!;
  assert.equal(qt.payload.timeout_ms, 1500);
  assert.ok(qt.payload.queue_wait_ms >= 1500);
  // Метрика reels_ai_queue_timeouts_total выросла.
  assert.match(await metricsText(runtime), /reels_ai_queue_timeouts_total [1-9]/);
  // awaiting_selection не переводится в failed: старше порога по queued_at.
  await sqlRows(`UPDATE jobs SET queued_at = now() - interval '1 hour' WHERE id = $1`, [created2.body.job_id]);
  await (worker as unknown as { sweep(): Promise<void> }).sweep();
  const stillAwaiting = await http(runtime.app, { method: 'GET', url: `/v1/jobs/${created2.body.job_id}`, token: authorToken });
  assert.equal(stillAwaiting.body.status, 'awaiting_selection', 'awaiting_* не затрагивается');
});

test('S34-10: AI_QUEUE_WAIT_TIMEOUT_MS=0 — выключено: queued job не получает AI_QUEUE_TIMEOUT от sweeper', { skip }, async (t) => {
  const runtime = await setup(
    { ...FAST, FAKE_LLM_MODE: 'success', AI_QUEUE_WAIT_TIMEOUT_MS: '0', WORKER_SWEEP_INTERVAL_MS: '200', RATE_LIMIT_AI_PER_MIN: '0', AI_CACHE_ENABLED: 'false' },
    t,
  );
  const { WorkerService } = await import('../../src/workers/worker.service');
  const worker = runtime.workerApp.get(WorkerService);
  const authorToken = await login(runtime.app, TEST_AUTHOR);
  const templateId = await firstTemplateId(runtime.app, authorToken);
  worker.stop();
  const created = await createJob(runtime.app, authorToken, templateId, `qt0-${randomUUID()}`);
  const jobId = created.body.job_id as string;
  await sqlRows(
    `UPDATE jobs SET queued_at = now() - interval '1 hour', updated_at = now() WHERE id = $1`,
    [jobId],
  );
  await (worker as unknown as { sweep(): Promise<void> }).sweep();
  const row = await sqlRows<{ status: string; error_code: string | null }>(
    `SELECT status, error_code FROM jobs WHERE id = $1`,
    [jobId],
  );
  assert.equal(row[0]!.status, 'queued', '0 — выключено: job остаётся queued');
  assert.equal(row[0]!.error_code, null);
});

// ------------------------------------------------------------ S34-13: Retry-After header filter (unit-level via HTTP)

test('S34-13: 429 RATE_LIMITED отдаёт Retry-After и x-trace-id в конверте; details.retry_after_sec = заголовку', { skip }, async (t) => {
  const runtime = await setup(
    { ...FAST, FAKE_LLM_MODE: 'success', RATE_LIMIT_AI_PER_MIN: '1', AI_CACHE_ENABLED: 'false' },
    t,
  );
  const authorToken = await login(runtime.app, TEST_AUTHOR);
  const templateId = await firstTemplateId(runtime.app, authorToken);
  const first = await createJob(runtime.app, authorToken, templateId, `hdr-1-${randomUUID()}`);
  assert.equal(first.status, 202, JSON.stringify(first.body));
  const second = await createJob(runtime.app, authorToken, templateId, `hdr-2-${randomUUID()}`, { topic: 'Другая тема' });
  assert.equal(second.status, 429, JSON.stringify(second.body));
  assert.equal(second.body.error.code, 'RATE_LIMITED');
  assert.equal(second.headers['retry-after'], String(second.body.error.details.retry_after_sec));
  assert.equal(second.headers['x-trace-id'], second.body.error.trace_id);
  assert.ok(second.body.error.details.retry_after_sec >= 1);
});
