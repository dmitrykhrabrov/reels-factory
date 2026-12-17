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

test('assistant-clarify: нехватка данных → вопрос, needs_clarification=true, без write/pending/job', { skip }, async (t) => {
  await resetDatabase();
  const runtime = await createRuntime({ FAKE_ASSISTANT_MODE: 'clarify' });
  t.after(() => runtime.close());
  const app = runtime.app;
  const token = await login(app, TEST_AUTHOR);

  const before = await http(app, { method: 'GET', url: '/v1/jobs', token });
  const chat = await http(app, {
    method: 'POST',
    url: '/v1/assistant/chat',
    token,
    headers: { 'idempotency-key': randomUUID() },
    payload: { message: 'Создай задачу.' },
  });
  assert.equal(chat.status, 200, JSON.stringify(chat.body));
  assert.equal(chat.body.reply.needs_clarification, true);
  assert.ok(chat.body.reply.answer.length > 0);
  assert.deepEqual(chat.body.pending_actions, []);
  assert.deepEqual(chat.body.reply.citations, []);
  assert.ok(
    chat.body.tool_calls.every((call: any) => call.tool_name !== 'jobs.create' && call.tool_name !== 'jobs.revise'),
  );
  const after = await http(app, { method: 'GET', url: '/v1/jobs', token });
  assert.equal(after.body.items.length, before.body.items.length);
  assert.equal(after.body.items.length, 0);

  const events = await sqlRows<{ event: string }>(
    `SELECT event FROM job_events WHERE trace_id = $1 AND event = 'assistant.clarification'`,
    [chat.body.trace_id],
  );
  assert.equal(events.length, 1);
  const pendingRows = await sqlRows(`SELECT id FROM assistant_pending_actions`);
  assert.equal(pendingRows.length, 0);
});

test('assistant-clarify: «Измени последнюю задачу» без job_id — уточнение, не выдуманный parent', { skip }, async (t) => {
  await resetDatabase();
  const runtime = await createRuntime({ FAKE_ASSISTANT_MODE: 'read_then_write' });
  t.after(() => runtime.close());
  const app = runtime.app;
  const token = await login(app, TEST_AUTHOR);

  const chat = await http(app, {
    method: 'POST',
    url: '/v1/assistant/chat',
    token,
    headers: { 'idempotency-key': randomUUID() },
    payload: { message: 'Измени последнюю задачу.' },
  });
  assert.equal(chat.status, 200, JSON.stringify(chat.body));
  assert.equal(chat.body.reply.needs_clarification, true);
  assert.deepEqual(chat.body.pending_actions, []);
  assert.ok(chat.body.tool_calls.every((call: any) => call.tool_name !== 'jobs.revise'));
  const jobs = await http(app, { method: 'GET', url: '/v1/jobs', token });
  assert.equal(jobs.body.items.length, 0);
  const pendingRows = await sqlRows(`SELECT id FROM assistant_pending_actions`);
  assert.equal(pendingRows.length, 0);
});
