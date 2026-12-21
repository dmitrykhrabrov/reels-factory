import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import {
  createRuntime,
  hasDatabase,
  http,
  login,
  resetDatabase,
  TEST_AUTHOR,
  TEST_OWNER,
  type TestRuntime,
} from '../support/harness';
import { sqlRows } from '../support/rag-fixtures';
import {
  LLM_CLIENT,
  LlmProviderError,
  LlmTimeoutError,
  type LlmClient,
} from '../../src/ai/llm.port';

const skip = !hasDatabase;
const RAW_SECRET = 'RAW_PROVIDER_BODY sk-live-secret-0123456789';

function failLlm(runtime: TestRuntime, error: () => LlmProviderError | LlmTimeoutError): void {
  const llm = runtime.app.get<LlmClient>(LLM_CLIENT);
  llm.chat = async () => {
    throw error();
  };
}

interface TurnRow {
  id: string;
  trace_id: string;
  status: string;
  error_code: string | null;
  response: Record<string, unknown> | null;
}

async function latestTurn(): Promise<TurnRow> {
  const rows = await sqlRows<TurnRow>(
    `SELECT id, trace_id, status, error_code, response FROM assistant_turns ORDER BY created_at DESC LIMIT 1`,
  );
  assert.ok(rows[0], 'assistant turn должен существовать');
  return rows[0]!;
}

function assertNoSecret(value: unknown, where: string): void {
  const serialized = JSON.stringify(value ?? null);
  assert.ok(!serialized.includes('RAW_PROVIDER_BODY'), `${where}: сырое тело провайдера не должно утекать`);
  assert.ok(!serialized.includes('sk-live-secret'), `${where}: ключ/секрет не должен утекать`);
  assert.ok(!serialized.includes('RAW_NETWORK'), `${where}: сырое сетевое сообщение не должно утекать`);
  assert.ok(!serialized.includes('RAW_TIMEOUT'), `${where}: сырое сообщение таймаута не должно утекать`);
}

test('F-14 assistant: network-ошибка — 502 AI_PROVIDER_ERROR с безопасными полями в API, событиях, БД и повторе', { skip }, async (t) => {
  await resetDatabase();
  const runtime = await createRuntime();
  t.after(() => runtime.close());
  const app = runtime.app;
  const token = await login(app, TEST_AUTHOR);
  failLlm(runtime, () => new LlmProviderError(`fetch failed: ENOTFOUND RAW_NETWORK ${RAW_SECRET}`, undefined, 'network', 'network'));

  const key = randomUUID();
  const payload = { message: 'что ты умеешь?' };
  const chat = await http(app, {
    method: 'POST',
    url: '/v1/assistant/chat',
    token,
    headers: { 'idempotency-key': key },
    payload,
  });
  assert.equal(chat.status, 502, JSON.stringify(chat.body));
  assert.equal(chat.body.error.code, 'AI_PROVIDER_ERROR');
  assert.equal(chat.body.error.message, 'AI-провайдер недоступен');
  assert.deepEqual(chat.body.error.details, {
    stage: 'assistant',
    attempt: 1,
    provider: 'fake',
    provider_code: 'network',
    provider_type: 'network',
    // Day 34 (TZ FR-D34-28): фактическая модель вызова в безопасных деталях.
    model: 'fake-llm',
  });
  assertNoSecret(chat.body, 'API-ошибка');

  const turn = await latestTurn();
  assert.equal(turn.status, 'failed');
  assert.equal(turn.error_code, 'AI_PROVIDER_ERROR');
  assert.deepEqual(
    (turn.response as { error_details?: unknown } | null)?.error_details,
    chat.body.error.details,
    'failed-turn хранит только безопасные provider-поля',
  );
  assertNoSecret(turn.response, 'assistant_turns.response');

  const llmEvents = await sqlRows<{ payload: Record<string, unknown> }>(
    `SELECT payload FROM job_events WHERE trace_id = $1 AND event = 'assistant.llm.call' AND status = 'failed'`,
    [turn.trace_id],
  );
  assert.equal(llmEvents.length, 1);
  assert.equal(llmEvents[0]!.payload.provider_code, 'network');
  assert.equal(llmEvents[0]!.payload.provider_type, 'network');
  assert.equal(llmEvents[0]!.payload.stage, 'assistant');
  assert.equal(llmEvents[0]!.payload.attempt, 1);
  assert.equal(llmEvents[0]!.payload.provider, 'fake');
  assert.ok(!('message' in llmEvents[0]!.payload), 'в событие не пишется message ошибки');
  assertNoSecret(llmEvents[0]!.payload, 'assistant.llm.call payload');

  const turnEvents = await sqlRows<{ payload: Record<string, unknown> }>(
    `SELECT payload FROM job_events WHERE trace_id = $1 AND event = 'assistant.turn.failed'`,
    [turn.trace_id],
  );
  assert.equal(turnEvents.length, 1);
  assert.equal(turnEvents[0]!.payload.provider_code, 'network');
  assert.equal(turnEvents[0]!.payload.provider_type, 'network');
  assertNoSecret(turnEvents[0]!.payload, 'assistant.turn.failed payload');

  // Повтор failed-turn с тем же Idempotency-Key сохраняет безопасные поля и не раскрывает сырое.
  const replay = await http(app, {
    method: 'POST',
    url: '/v1/assistant/chat',
    token,
    headers: { 'idempotency-key': key },
    payload,
  });
  assert.equal(replay.status, 502, JSON.stringify(replay.body));
  assert.equal(replay.body.error.code, 'AI_PROVIDER_ERROR');
  assert.deepEqual(replay.body.error.details, chat.body.error.details);
  assertNoSecret(replay.body, 'API-ошибка replay');
});

test('F-14 assistant: HTTP 401 — provider_status виден в API, событиях и monitoring/detail, без утечек', { skip }, async (t) => {
  await resetDatabase();
  const runtime = await createRuntime();
  t.after(() => runtime.close());
  const app = runtime.app;
  const token = await login(app, TEST_AUTHOR);
  const ownerToken = await login(app, TEST_OWNER);
  failLlm(
    runtime,
    () => new LlmProviderError(`HTTP 401: ${RAW_SECRET}`, undefined, 'http_error', 'http', 401),
  );

  const chat = await http(app, {
    method: 'POST',
    url: '/v1/assistant/chat',
    token,
    headers: { 'idempotency-key': randomUUID() },
    payload: { message: 'что ты умеешь?' },
  });
  assert.equal(chat.status, 502, JSON.stringify(chat.body));
  assert.equal(chat.body.error.code, 'AI_PROVIDER_ERROR');
  assert.deepEqual(chat.body.error.details, {
    stage: 'assistant',
    attempt: 1,
    provider: 'fake',
    provider_code: 'http_error',
    provider_type: 'http',
    provider_status: 401,
    // Day 34 (TZ FR-D34-28): фактическая модель вызова в безопасных деталях.
    model: 'fake-llm',
  });
  assertNoSecret(chat.body, 'API-ошибка HTTP');

  const turn = await latestTurn();
  assertNoSecret(turn.response, 'assistant_turns.response HTTP');
  const llmEvents = await sqlRows<{ payload: Record<string, unknown> }>(
    `SELECT payload FROM job_events WHERE trace_id = $1 AND event = 'assistant.llm.call'`,
    [turn.trace_id],
  );
  assert.equal(llmEvents.length, 1);
  assert.equal(llmEvents[0]!.payload.provider_status, 401);
  assert.equal(llmEvents[0]!.payload.provider_code, 'http_error');
  assertNoSecret(llmEvents[0]!.payload, 'assistant.llm.call HTTP payload');

  const detail = await http(app, {
    method: 'GET',
    url: `/v1/monitoring/requests/${turn.id}`,
    token: ownerToken,
  });
  assert.equal(detail.status, 200, JSON.stringify(detail.body));
  const call = detail.body.calls.find((item: any) => item.stage === 'assistant');
  assert.ok(call, 'monitoring detail должен содержать вызов assistant');
  assert.equal(call.provider_code, 'http_error');
  assert.equal(call.provider_type, 'http');
  assert.equal(call.provider_status, 401);
  assert.equal(call.error_code, 'AI_PROVIDER_ERROR');
  assert.equal(detail.body.failure.provider_code, 'http_error');
  assert.equal(detail.body.failure.provider_type, 'http');
  assert.equal(detail.body.failure.provider_status, 401);
  assert.ok(detail.body.errors.some((item: any) => item.provider_code === 'http_error'));
  assertNoSecret(detail.body, 'monitoring detail');
});

test('F-14 assistant: таймаут — 504 AI_TIMEOUT с безопасными полями, без сырого сообщения', { skip }, async (t) => {
  await resetDatabase();
  const runtime = await createRuntime({
    ASSISTANT_LLM_TIMEOUT_MS: '1000',
    ASSISTANT_TOTAL_TIMEOUT_MS: '5000',
  });
  t.after(() => runtime.close());
  const app = runtime.app;
  const token = await login(app, TEST_AUTHOR);
  failLlm(runtime, () => new LlmTimeoutError(`RAW_TIMEOUT ${RAW_SECRET}`));

  const chat = await http(app, {
    method: 'POST',
    url: '/v1/assistant/chat',
    token,
    headers: { 'idempotency-key': randomUUID() },
    payload: { message: 'что ты умеешь?' },
  });
  assert.equal(chat.status, 504, JSON.stringify(chat.body));
  assert.equal(chat.body.error.code, 'AI_TIMEOUT');
  assert.deepEqual(chat.body.error.details, {
    stage: 'assistant',
    attempt: 1,
    provider: 'fake',
    timeout_ms: 1000,
    type: 'stage_timeout',
  });
  assertNoSecret(chat.body, 'API-ошибка timeout');

  const turn = await latestTurn();
  assert.equal(turn.status, 'failed');
  assert.equal(turn.error_code, 'AI_TIMEOUT');
  assertNoSecret(turn.response, 'assistant_turns.response timeout');
  const llmEvents = await sqlRows<{ payload: Record<string, unknown> }>(
    `SELECT payload FROM job_events WHERE trace_id = $1 AND event = 'assistant.llm.call'`,
    [turn.trace_id],
  );
  assert.equal(llmEvents.length, 1);
  assert.equal(llmEvents[0]!.payload.type, 'stage_timeout');
  assert.equal(llmEvents[0]!.payload.timeout_ms, 1000);
  assert.equal(llmEvents[0]!.payload.provider, 'fake');
  assert.equal(llmEvents[0]!.payload.provider_code, undefined);
  assertNoSecret(llmEvents[0]!.payload, 'assistant.llm.call timeout payload');
});
