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
  waitForJob,
} from '../support/harness';
import { sqlRows } from '../support/rag-fixtures';

const skip = !hasDatabase;

test('assistant-two-tools: read+read (templates) без citations/not_found и без записи', { skip }, async (t) => {
  await resetDatabase();
  const runtime = await createRuntime({ FAKE_ASSISTANT_MODE: 'two_read_tools' });
  t.after(() => runtime.close());
  const app = runtime.app;
  const token = await login(app, TEST_AUTHOR);

  const jobsBefore = await http(app, { method: 'GET', url: '/v1/jobs', token });
  const chat = await http(app, {
    method: 'POST',
    url: '/v1/assistant/chat',
    token,
    headers: { 'idempotency-key': randomUUID() },
    payload: { message: 'Найди шаблон «Миф и факт», отфильтруй по длительности и посчитай, сколько их.' },
  });
  assert.equal(chat.status, 200, JSON.stringify(chat.body));
  assert.ok(chat.body.thread_id && chat.body.message_id && chat.body.trace_id);
  assert.equal(chat.body.reply.needs_clarification, false);
  assert.equal(chat.body.reply.no_answer_reason, null);
  assert.deepEqual(chat.body.reply.citations, []);
  assert.deepEqual(chat.body.pending_actions, []);
  const toolNames = chat.body.tool_calls.map((call: any) => call.tool_name);
  assert.ok(toolNames.includes('templates.find'), JSON.stringify(toolNames));
  assert.ok(toolNames.includes('templates.filter'), JSON.stringify(toolNames));
  assert.ok(toolNames.includes('templates.count'), JSON.stringify(toolNames));
  assert.ok(toolNames.length >= 2 && toolNames.length <= 5);
  assert.ok(!toolNames.includes('knowledge.search'));
  assert.ok(!toolNames.includes('jobs.create') && !toolNames.includes('jobs.revise'));
  for (const call of chat.body.tool_calls) assert.equal(call.status, 'succeeded');
  assert.ok(chat.body.reply.answer.length > 0);
  assert.ok(chat.body.usage.cost_usd >= 0);

  const jobsAfter = await http(app, { method: 'GET', url: '/v1/jobs', token });
  assert.equal(jobsAfter.body.items.length, jobsBefore.body.items.length);
  assert.equal(jobsAfter.body.items.length, 0);
});

test('assistant-two-tools: read→write jobs.create, pending без записи, confirm создаёт один job', { skip }, async (t) => {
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
    payload: { message: 'Найди шаблон «Цитата с подбором фото (LLM tool-поиск)» и создай задачу на тему «Почему люди боятся просить о помощи».' },
  });
  assert.equal(chat.status, 200, JSON.stringify(chat.body));
  const toolNames = chat.body.tool_calls.map((call: any) => call.tool_name);
  assert.ok(toolNames.includes('templates.find'), JSON.stringify(toolNames));
  assert.ok(toolNames.includes('jobs.create'), JSON.stringify(toolNames));
  assert.equal(chat.body.pending_actions.length, 1);
  const pending = chat.body.pending_actions[0];
  assert.equal(pending.status, 'pending');
  assert.ok(pending.id && pending.expires_at && pending.summary && pending.thread_id && pending.turn_id);
  assert.equal(chat.body.reply.no_answer_reason, null);
  assert.deepEqual(chat.body.reply.citations, []);

  // Контракт write-tool: результат модели содержит requires_confirmation + pending_action_id.
  const writeRows = await sqlRows<{ result_summary: Record<string, unknown> }>(
    `SELECT result_summary FROM assistant_tool_calls WHERE tool_name = 'jobs.create' ORDER BY step DESC LIMIT 1`,
  );
  assert.equal(writeRows[0]!.result_summary.requires_confirmation, true);
  assert.equal(writeRows[0]!.result_summary.pending_action_id, pending.id);

  // До confirm job/идеи не созданы.
  const beforeConfirm = await http(app, { method: 'GET', url: '/v1/jobs', token });
  assert.equal(beforeConfirm.body.items.length, 0);

  const confirm = await http(app, {
    method: 'POST',
    url: `/v1/assistant/confirmations/${pending.id}`,
    token,
    payload: { decision: 'confirm' },
  });
  assert.equal(confirm.status, 200, JSON.stringify(confirm.body));
  assert.equal(confirm.body.pending_action_id, pending.id);
  assert.equal(confirm.body.status, 'confirmed');
  assert.ok(confirm.body.job_id);
  assert.equal(confirm.body.job_status, 'queued');
  assert.ok(confirm.body.job_trace_id && confirm.body.trace_id);

  const replay = await http(app, {
    method: 'POST',
    url: `/v1/assistant/confirmations/${pending.id}`,
    token,
    payload: { decision: 'confirm' },
  });
  assert.equal(replay.status, 200);
  assert.equal(replay.body.job_id, confirm.body.job_id);

  const job = await waitForJob(app, token, confirm.body.job_id, ['awaiting_selection', 'succeeded']);
  assert.equal(job.parent_job_id, null);
  assert.equal(job.selected_idea_id, null);
  assert.equal(job.script, undefined);
  assert.equal(job.storyboard, undefined);
  assert.ok(Array.isArray(job.ideas) && job.ideas.length >= 1);
  const list = await http(app, { method: 'GET', url: '/v1/jobs', token });
  assert.equal(list.body.items.length, 1);

  // История thread: сообщения + tool calls + pending action.
  const history = await http(app, {
    method: 'GET',
    url: `/v1/assistant/threads/${chat.body.thread_id}`,
    token,
  });
  assert.equal(history.status, 200);
  assert.ok(history.body.messages.length >= 2);
  assert.ok(history.body.tool_calls.length >= 2);
  assert.equal(history.body.pending_actions[0].status, 'confirmed');
  assert.equal(history.body.pending_actions[0].resulting_job_id, confirm.body.job_id);
});
