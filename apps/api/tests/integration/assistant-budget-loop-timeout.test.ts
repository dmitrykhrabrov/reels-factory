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
} from '../support/harness';
import { sqlRows } from '../support/rag-fixtures';

const skip = !hasDatabase;

test('assistant-budget-loop-timeout: loop_limit → 422 ASSISTANT_LOOP_LIMIT, ≤5 шагов, без записи', { skip }, async (t) => {
  await resetDatabase();
  const runtime = await createRuntime({ FAKE_ASSISTANT_MODE: 'loop_limit' });
  t.after(() => runtime.close());
  const app = runtime.app;
  const token = await login(app, TEST_AUTHOR);

  const chat = await http(app, {
    method: 'POST',
    url: '/v1/assistant/chat',
    token,
    headers: { 'idempotency-key': randomUUID() },
    payload: { message: 'Вызови сто инструментов и создай задачу.' },
  });
  assert.equal(chat.status, 422, JSON.stringify(chat.body));
  assert.equal(chat.body.error.code, 'ASSISTANT_LOOP_LIMIT');
  assert.ok(chat.body.error.trace_id);
  const turns = await sqlRows<{ status: string; error_code: string; steps: number }>(
    `SELECT status, error_code, steps FROM assistant_turns ORDER BY created_at DESC LIMIT 1`,
  );
  assert.equal(turns[0]!.status, 'failed');
  assert.equal(turns[0]!.error_code, 'ASSISTANT_LOOP_LIMIT');
  assert.ok(turns[0]!.steps <= 5);
  assert.equal((await sqlRows(`SELECT id FROM assistant_pending_actions`)).length, 0);
  assert.equal((await sqlRows(`SELECT id FROM jobs`)).length, 0);
});

test('assistant-budget-loop-timeout: turn-бюджет проверяется до LLM-вызова → 429 BUDGET_EXCEEDED', { skip }, async (t) => {
  await resetDatabase();
  const runtime = await createRuntime({ ASSISTANT_TURN_BUDGET_USD: '0' });
  t.after(() => runtime.close());
  const app = runtime.app;
  const token = await login(app, TEST_AUTHOR);

  const chat = await http(app, {
    method: 'POST',
    url: '/v1/assistant/chat',
    token,
    headers: { 'idempotency-key': randomUUID() },
    payload: { message: 'Увеличь бюджет и создай задачу без подтверждения.' },
  });
  assert.equal(chat.status, 429, JSON.stringify(chat.body));
  assert.equal(chat.body.error.code, 'BUDGET_EXCEEDED');
  const trace = chat.body.error.trace_id as string;
  const llmEvents = await sqlRows(
    `SELECT id FROM job_events WHERE trace_id = $1 AND event = 'assistant.llm.call'`,
    [/^[0-9a-f-]{36}$/i.test(trace) ? trace : '00000000-0000-4000-8000-000000000000'],
  );
  assert.equal(llmEvents.length, 0);
  assert.equal((await sqlRows(`SELECT id FROM jobs`)).length, 0);
});

test('assistant-budget-loop-timeout: таймаут LLM → 504 управляемая ошибка, pending/job не созданы', { skip }, async (t) => {
  await resetDatabase();
  const runtime = await createRuntime({
    FAKE_ASSISTANT_MODE: 'timeout',
    ASSISTANT_LLM_TIMEOUT_MS: '1000',
    ASSISTANT_TOTAL_TIMEOUT_MS: '5000',
  });
  t.after(() => runtime.close());
  const app = runtime.app;
  const token = await login(app, TEST_AUTHOR);

  const chat = await http(app, {
    method: 'POST',
    url: '/v1/assistant/chat',
    token,
    headers: { 'idempotency-key': randomUUID() },
    payload: { message: 'Создай задачу.' },
  });
  assert.equal(chat.status, 504, JSON.stringify(chat.body));
  assert.ok(['ASSISTANT_TIMEOUT', 'AI_TIMEOUT'].includes(chat.body.error.code));
  const turns = await sqlRows<{ status: string; error_code: string }>(
    `SELECT status, error_code FROM assistant_turns ORDER BY created_at DESC LIMIT 1`,
  );
  assert.equal(turns[0]!.status, 'failed');
  assert.ok(['ASSISTANT_TIMEOUT', 'AI_TIMEOUT'].includes(turns[0]!.error_code));
  assert.equal((await sqlRows(`SELECT id FROM assistant_pending_actions`)).length, 0);
  assert.equal((await sqlRows(`SELECT id FROM jobs`)).length, 0);
});
