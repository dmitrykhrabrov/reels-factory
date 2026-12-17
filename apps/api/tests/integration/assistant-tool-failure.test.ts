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

const skip = !hasDatabase;

test('assistant-tool-failure: FAKE_TOOL_MODE=error на knowledge.search — сообщение о проблеме, без цитат', { skip }, async (t) => {
  await resetDatabase();
  const runtime = await createRuntime({
    FAKE_ASSISTANT_MODE: 'success',
    FAKE_TOOL_MODE: 'error',
    FAKE_TOOL_NAME: 'knowledge.search',
  });
  t.after(() => runtime.close());
  const app = runtime.app;
  const token = await login(app, TEST_AUTHOR);

  const chat = await http(app, {
    method: 'POST',
    url: '/v1/assistant/chat',
    token,
    headers: { 'idempotency-key': randomUUID() },
    payload: { message: 'Найди в библиотеке, что сказано о привязанности, и процитируй.' },
  });
  assert.equal(chat.status, 200, JSON.stringify(chat.body));
  assert.equal(chat.body.reply.no_answer_reason, 'tool_error');
  assert.deepEqual(chat.body.reply.citations, []);
  assert.deepEqual(chat.body.pending_actions, []);
  assert.ok(chat.body.reply.answer.length > 0);
  assert.ok(chat.body.reply.answer.toLowerCase().includes('не удалось') || chat.body.reply.answer.includes('ошибк'));
  const call = chat.body.tool_calls.find((c: any) => c.tool_name === 'knowledge.search');
  assert.ok(call);
  assert.equal(call.status, 'failed');
  assert.equal(call.error_code, 'TOOL_UNAVAILABLE');
});

test('assistant-tool-failure: FAKE_ASSISTANT_MODE=tool_error — без выдуманных чисел/сущностей', { skip }, async (t) => {
  await resetDatabase();
  const runtime = await createRuntime({ FAKE_ASSISTANT_MODE: 'tool_error' });
  t.after(() => runtime.close());
  const app = runtime.app;
  const token = await login(app, TEST_AUTHOR);

  const chat = await http(app, {
    method: 'POST',
    url: '/v1/assistant/chat',
    token,
    headers: { 'idempotency-key': randomUUID() },
    payload: { message: 'Сколько у меня задач в статусе failed?' },
  });
  assert.equal(chat.status, 200, JSON.stringify(chat.body));
  assert.equal(chat.body.reply.no_answer_reason, 'tool_error');
  assert.deepEqual(chat.body.reply.citations, []);
  assert.deepEqual(chat.body.pending_actions, []);
  assert.ok(!/\b0\b/.test(chat.body.reply.answer), chat.body.reply.answer);
  const jobs = await http(app, { method: 'GET', url: '/v1/jobs', token });
  assert.equal(jobs.body.items.length, 0);
});
