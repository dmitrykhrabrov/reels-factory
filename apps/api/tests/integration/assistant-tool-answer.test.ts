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
  waitForJob,
} from '../support/harness';

const skip = !hasDatabase;

test('assistant-tool-answer: templates.count без knowledge.search — число сохраняется, no_answer_reason≠not_found', { skip }, async (t) => {
  await resetDatabase();
  const runtime = await createRuntime({ FAKE_ASSISTANT_MODE: 'two_read_tools' });
  t.after(() => runtime.close());
  const app = runtime.app;
  const token = await login(app, TEST_AUTHOR);

  const chat = await http(app, {
    method: 'POST',
    url: '/v1/assistant/chat',
    token,
    headers: { 'idempotency-key': randomUUID() },
    payload: { message: 'Найди шаблон «Миф и факт», отфильтруй по длительности и посчитай, сколько их.' },
  });
  assert.equal(chat.status, 200, JSON.stringify(chat.body));
  const toolNames = chat.body.tool_calls.map((call: any) => call.tool_name);
  assert.ok(toolNames.includes('templates.count'));
  assert.ok(!toolNames.includes('knowledge.search'));
  assert.equal(chat.body.reply.no_answer_reason, null);
  assert.deepEqual(chat.body.reply.citations, []);
  assert.match(chat.body.reply.answer, /Подходящих шаблонов: \d+/);
});

test('assistant-tool-answer: jobs.get без knowledge.search — статус/идеи сохраняются, не «не найдено»', { skip }, async (t) => {
  await resetDatabase();
  const runtime = await createRuntime({ FAKE_ASSISTANT_MODE: 'two_read_tools' });
  t.after(() => runtime.close());
  const app = runtime.app;
  const token = await login(app, TEST_AUTHOR);
  const templateId = await firstTemplateId(app, token);
  const created = await createJob(app, token, templateId, randomUUID());
  assert.equal(created.status, 202, JSON.stringify(created.body));
  const jobId = created.body.job_id as string;
  const job = await waitForJob(app, token, jobId, ['awaiting_selection']);

  const chat = await http(app, {
    method: 'POST',
    url: '/v1/assistant/chat',
    token,
    headers: { 'idempotency-key': randomUUID() },
    payload: { message: `Покажи статус задачи ${jobId}` },
  });
  assert.equal(chat.status, 200, JSON.stringify(chat.body));
  const call = chat.body.tool_calls.find((item: any) => item.tool_name === 'jobs.get');
  assert.ok(call && call.status === 'succeeded');
  assert.ok(!chat.body.tool_calls.some((item: any) => item.tool_name === 'knowledge.search'));
  assert.equal(chat.body.reply.answer, 'Данные задачи получены.');
  assert.equal(chat.body.reply.no_answer_reason, null);
  assert.deepEqual(chat.body.reply.citations, []);
  assert.deepEqual(chat.body.pending_actions, []);
  assert.equal(job.status, 'awaiting_selection');
});
