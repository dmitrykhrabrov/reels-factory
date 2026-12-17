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
  waitForJob,
} from '../support/harness';
import { sqlRows } from '../support/rag-fixtures';

const skip = !hasDatabase;

test('jobs-revise-parent: новый job с parent_job_id и новым ключом/trace; старый job неизменяем', { skip }, async (t) => {
  await resetDatabase();
  const runtime = await createRuntime({ FAKE_ASSISTANT_MODE: 'read_then_write' });
  t.after(() => runtime.close());
  const app = runtime.app;
  const authorToken = await login(app, TEST_AUTHOR);
  const ownerToken = await login(app, TEST_OWNER);
  const templateId = await firstTemplateId(app, authorToken);

  const created = await createJob(app, authorToken, templateId, randomUUID());
  assert.equal(created.status, 202, JSON.stringify(created.body));
  const parentId = created.body.job_id as string;
  await waitForJob(app, authorToken, parentId, ['awaiting_selection']);

  const parentBefore = await http(app, { method: 'GET', url: `/v1/jobs/${parentId}`, token: authorToken });
  const eventsBefore = await http(app, { method: 'GET', url: `/v1/jobs/${parentId}/events`, token: ownerToken });
  assert.equal(parentBefore.status, 200);
  assert.equal(eventsBefore.status, 200);

  const chat = await http(app, {
    method: 'POST',
    url: '/v1/assistant/chat',
    token: authorToken,
    headers: { 'idempotency-key': randomUUID() },
    payload: { message: `Измени тему задачи ${parentId} на «Новая тема версии» и создай новую версию.` },
  });
  assert.equal(chat.status, 200, JSON.stringify(chat.body));
  const toolNames = chat.body.tool_calls.map((call: any) => call.tool_name);
  assert.ok(toolNames.includes('jobs.get'), JSON.stringify(toolNames));
  assert.ok(toolNames.includes('jobs.revise'), JSON.stringify(toolNames));
  assert.equal(chat.body.pending_actions.length, 1);
  const pending = chat.body.pending_actions[0];
  assert.equal(pending.status, 'pending');
  assert.equal(pending.summary.parent_job_id, parentId);
  assert.ok(Array.isArray(pending.summary.changes) && pending.summary.changes.length >= 1);
  const changes = pending.summary.changes as Array<{ field: string; before: unknown; after: unknown }>;
  assert.ok(changes.some((change) => change.field === 'topic' && change.before !== change.after));

  // До confirm job не создан, старый не изменён.
  const pendingJobs = await sqlRows<{ count: string }>(`SELECT count(*) AS count FROM jobs`);
  assert.equal(Number(pendingJobs[0]!.count), 1);

  const confirm = await http(app, {
    method: 'POST',
    url: `/v1/assistant/confirmations/${pending.id}`,
    token: authorToken,
    payload: { decision: 'confirm' },
  });
  assert.equal(confirm.status, 200, JSON.stringify(confirm.body));
  assert.equal(confirm.body.status, 'confirmed');
  assert.equal(confirm.body.job_status, 'queued');
  const newJobId = confirm.body.job_id as string;
  assert.notEqual(newJobId, parentId);

  const replay = await http(app, {
    method: 'POST',
    url: `/v1/assistant/confirmations/${pending.id}`,
    token: authorToken,
    payload: { decision: 'confirm' },
  });
  assert.equal(replay.status, 200);
  assert.equal(replay.body.job_id, newJobId);
  const jobsAfter = await sqlRows<{ count: string }>(`SELECT count(*) AS count FROM jobs`);
  assert.equal(Number(jobsAfter[0]!.count), 2);

  const newJob = await http(app, { method: 'GET', url: `/v1/jobs/${newJobId}`, token: authorToken });
  assert.equal(newJob.status, 200);
  assert.equal(newJob.body.parent_job_id, parentId);
  assert.notEqual(newJob.body.id, parentId);
  assert.equal(newJob.body.selected_idea_id, null);
  assert.equal(newJob.body.script, undefined);
  assert.equal(newJob.body.storyboard, undefined);
  assert.notEqual(newJob.body.trace_id, parentBefore.body.trace_id);
  assert.equal(newJob.body.trace_id, confirm.body.job_trace_id);
  assert.equal(newJob.body.input.topic, 'Новая тема задачи из помощника');

  // Старый job, снимок, идеи, артефакты и события не изменились.
  const parentAfter = await http(app, { method: 'GET', url: `/v1/jobs/${parentId}`, token: authorToken });
  assert.deepEqual(parentAfter.body, parentBefore.body);
  const eventsAfter = await http(app, { method: 'GET', url: `/v1/jobs/${parentId}/events`, token: ownerToken });
  assert.deepEqual(eventsAfter.body, eventsBefore.body);

  const keys = await sqlRows<{ id: string; idempotency_key: string }>(
    `SELECT id, idempotency_key FROM jobs WHERE id = ANY($1::uuid[])`,
    [[parentId, newJobId]],
  );
  const keyById = new Map(keys.map((row) => [row.id, row.idempotency_key]));
  assert.notEqual(keyById.get(parentId), keyById.get(newJobId));
  assert.ok((keyById.get(newJobId) ?? '').startsWith('assistant-pending:'));

  // Новый job получает свежие идеи async; старый остаётся awaiting_selection.
  const parentStill = await http(app, { method: 'GET', url: `/v1/jobs/${parentId}`, token: authorToken });
  assert.equal(parentStill.body.status, 'awaiting_selection');
  const newProcessed = await waitForJob(app, authorToken, newJobId, ['awaiting_selection', 'succeeded']);
  assert.ok(Array.isArray(newProcessed.ideas) && newProcessed.ideas.length >= 1);
});
