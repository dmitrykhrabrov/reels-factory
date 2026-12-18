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

const skip = !hasDatabase;

test('jobs-create: confirm создаёт job с идеями (не видео/скрипт), выбор идеи — отдельный человек-шаг', { skip }, async (t) => {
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
    payload: { message: 'Найди шаблон «Цитата на стоковом фоне» и создай задачу на тему «Почему люди боятся просить о помощи».' },
  });
  assert.equal(chat.status, 200, JSON.stringify(chat.body));
  const pending = chat.body.pending_actions[0];
  assert.ok(pending);
  const confirm = await http(app, {
    method: 'POST',
    url: `/v1/assistant/confirmations/${pending.id}`,
    token,
    payload: { decision: 'confirm' },
  });
  assert.equal(confirm.status, 200, JSON.stringify(confirm.body));
  const jobId = confirm.body.job_id as string;

  const awaiting = await waitForJob(app, token, jobId, ['awaiting_selection']);
  assert.equal(awaiting.parent_job_id, null);
  assert.equal(awaiting.selected_idea_id, null);
  assert.equal(awaiting.script, undefined);
  assert.equal(awaiting.storyboard, undefined);
  assert.ok(Array.isArray(awaiting.ideas) && awaiting.ideas.length >= 1 && awaiting.ideas.length <= 3);
  assert.equal(awaiting.status, 'awaiting_selection');

  // Выбор идеи — отдельный человек-шаг (S1 endpoint), не tool.
  const ideaId = awaiting.ideas[0].idea_id;
  const select = await http(app, {
    method: 'POST',
    url: `/v1/jobs/${jobId}/select-idea`,
    token,
    headers: { 'idempotency-key': randomUUID() },
    payload: { idea_id: ideaId },
  });
  assert.equal(select.status, 202, JSON.stringify(select.body));
  const done = await waitForJob(app, token, jobId, ['succeeded']);
  assert.equal(done.selected_idea_id, ideaId);
  assert.ok(done.script && Array.isArray(done.script.scenes));
  assert.ok(done.storyboard && Array.isArray(done.storyboard.slots));
  assert.equal(done.parent_job_id, null);
});
