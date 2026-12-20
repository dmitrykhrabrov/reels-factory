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
} from '../support/harness';
import { sqlRows } from '../support/rag-fixtures';

const skip = !hasDatabase;

async function createPending(app: any, token: string): Promise<any> {
  const chat = await http(app, {
    method: 'POST',
    url: '/v1/assistant/chat',
    token,
    headers: { 'idempotency-key': randomUUID() },
    payload: { message: 'Найди шаблон «Цитата с подбором фото (LLM tool-поиск)» и создай задачу на тему «Проверка pending».' },
  });
  assert.equal(chat.status, 200, JSON.stringify(chat.body));
  const pending = chat.body.pending_actions[0];
  assert.ok(pending, 'pending action создана');
  assert.equal(pending.status, 'pending');
  return pending;
}

test('pending-action-lifecycle: cancel идемпотентен, confirm после cancel — 409, job не создан', { skip }, async (t) => {
  await resetDatabase();
  const runtime = await createRuntime({ FAKE_ASSISTANT_MODE: 'read_then_write' });
  t.after(() => runtime.close());
  const app = runtime.app;
  const token = await login(app, TEST_AUTHOR);
  const pending = await createPending(app, token);

  const cancel = await http(app, {
    method: 'POST',
    url: `/v1/assistant/confirmations/${pending.id}`,
    token,
    payload: { decision: 'cancel' },
  });
  assert.equal(cancel.status, 200, JSON.stringify(cancel.body));
  assert.equal(cancel.body.status, 'cancelled');
  const cancelAgain = await http(app, {
    method: 'POST',
    url: `/v1/assistant/confirmations/${pending.id}`,
    token,
    payload: { decision: 'cancel' },
  });
  assert.equal(cancelAgain.status, 200);
  assert.equal(cancelAgain.body.status, 'cancelled');
  const confirm = await http(app, {
    method: 'POST',
    url: `/v1/assistant/confirmations/${pending.id}`,
    token,
    payload: { decision: 'confirm' },
  });
  assert.equal(confirm.status, 409);
  assert.equal(confirm.body.error.code, 'PENDING_ACTION_STATE_CONFLICT');
  const jobs = await http(app, { method: 'GET', url: '/v1/jobs', token });
  assert.equal(jobs.body.items.length, 0);
});

test('pending-action-lifecycle: confirm идемпотентен, ровно один job; cancel после confirm — 409', { skip }, async (t) => {
  await resetDatabase();
  const runtime = await createRuntime({ FAKE_ASSISTANT_MODE: 'read_then_write' });
  t.after(() => runtime.close());
  const app = runtime.app;
  const token = await login(app, TEST_AUTHOR);
  const pending = await createPending(app, token);

  const confirm = await http(app, {
    method: 'POST',
    url: `/v1/assistant/confirmations/${pending.id}`,
    token,
    payload: { decision: 'confirm' },
  });
  assert.equal(confirm.status, 200, JSON.stringify(confirm.body));
  assert.equal(confirm.body.status, 'confirmed');
  assert.ok(confirm.body.job_id);
  const replay = await http(app, {
    method: 'POST',
    url: `/v1/assistant/confirmations/${pending.id}`,
    token,
    payload: { decision: 'confirm' },
  });
  assert.equal(replay.status, 200);
  assert.equal(replay.body.job_id, confirm.body.job_id);
  const cancelAfter = await http(app, {
    method: 'POST',
    url: `/v1/assistant/confirmations/${pending.id}`,
    token,
    payload: { decision: 'cancel' },
  });
  assert.equal(cancelAfter.status, 409);
  assert.equal(cancelAfter.body.error.code, 'PENDING_ACTION_STATE_CONFLICT');

  const jobs = await sqlRows<{ count: string }>(`SELECT count(*) AS count FROM jobs`);
  assert.equal(Number(jobs[0]!.count), 1);
  const confirmedEvents = await sqlRows(
    `SELECT id FROM job_events WHERE event = 'assistant.pending_action.confirmed' AND payload->>'pending_action_id' = $1`,
    [pending.id],
  );
  assert.equal(confirmedEvents.length, 1);
});

test('pending-action-lifecycle: конкурентный confirm — один переход и один job', { skip }, async (t) => {
  await resetDatabase();
  const runtime = await createRuntime({ FAKE_ASSISTANT_MODE: 'read_then_write' });
  t.after(() => runtime.close());
  const app = runtime.app;
  const token = await login(app, TEST_AUTHOR);
  const pending = await createPending(app, token);

  const [a, b] = await Promise.all([
    http(app, { method: 'POST', url: `/v1/assistant/confirmations/${pending.id}`, token, payload: { decision: 'confirm' } }),
    http(app, { method: 'POST', url: `/v1/assistant/confirmations/${pending.id}`, token, payload: { decision: 'confirm' } }),
  ]);
  assert.equal(a.status, 200, JSON.stringify(a.body));
  assert.equal(b.status, 200, JSON.stringify(b.body));
  assert.equal(a.body.job_id, b.body.job_id);
  const jobs = await sqlRows<{ count: string }>(`SELECT count(*) AS count FROM jobs`);
  assert.equal(Number(jobs[0]!.count), 1);
  const confirmedEvents = await sqlRows(
    `SELECT id FROM job_events WHERE event = 'assistant.pending_action.confirmed' AND payload->>'pending_action_id' = $1`,
    [pending.id],
  );
  assert.equal(confirmedEvents.length, 1);
});

test('pending-action-lifecycle: чужая заявка/thread — 404 без раскрытия, заявка остаётся pending', { skip }, async (t) => {
  await resetDatabase();
  const runtime = await createRuntime({ FAKE_ASSISTANT_MODE: 'read_then_write' });
  t.after(() => runtime.close());
  const app = runtime.app;
  const authorToken = await login(app, TEST_AUTHOR);
  const ownerToken = await login(app, TEST_OWNER);
  const pending = await createPending(app, authorToken);

  const foreignConfirm = await http(app, {
    method: 'POST',
    url: `/v1/assistant/confirmations/${pending.id}`,
    token: ownerToken,
    payload: { decision: 'confirm' },
  });
  assert.equal(foreignConfirm.status, 404);
  assert.equal(foreignConfirm.body.error.code, 'PENDING_ACTION_NOT_FOUND');
  const foreignThread = await http(app, {
    method: 'GET',
    url: `/v1/assistant/threads/${pending.thread_id}`,
    token: ownerToken,
  });
  assert.equal(foreignThread.status, 404);

  const pendingRows = await sqlRows<{ status: string }>(
    `SELECT status FROM assistant_pending_actions WHERE id = $1`,
    [pending.id],
  );
  assert.equal(pendingRows[0]!.status, 'pending');
  const ownConfirm = await http(app, {
    method: 'POST',
    url: `/v1/assistant/confirmations/${pending.id}`,
    token: authorToken,
    payload: { decision: 'confirm' },
  });
  assert.equal(ownConfirm.status, 200);
  assert.equal(ownConfirm.body.status, 'confirmed');
});

test('pending-action-lifecycle: истечение TTL — expired, confirm/cancel 409, job не создан', { skip }, async (t) => {
  await resetDatabase();
  const runtime = await createRuntime({ FAKE_ASSISTANT_MODE: 'read_then_write' });
  t.after(() => runtime.close());
  const app = runtime.app;
  const token = await login(app, TEST_AUTHOR);
  const pending = await createPending(app, token);

  await sqlRows(`UPDATE assistant_pending_actions SET expires_at = now() - interval '1 second' WHERE id = $1`, [
    pending.id,
  ]);
  const confirm = await http(app, {
    method: 'POST',
    url: `/v1/assistant/confirmations/${pending.id}`,
    token,
    payload: { decision: 'confirm' },
  });
  assert.equal(confirm.status, 409);
  assert.equal(confirm.body.error.code, 'PENDING_ACTION_EXPIRED');
  const repeat = await http(app, {
    method: 'POST',
    url: `/v1/assistant/confirmations/${pending.id}`,
    token,
    payload: { decision: 'confirm' },
  });
  assert.equal(repeat.status, 409);
  assert.equal(repeat.body.error.code, 'PENDING_ACTION_EXPIRED');
  const rows = await sqlRows<{ status: string }>(`SELECT status FROM assistant_pending_actions WHERE id = $1`, [
    pending.id,
  ]);
  assert.equal(rows[0]!.status, 'expired');
  const jobs = await sqlRows<{ count: string }>(`SELECT count(*) AS count FROM jobs`);
  assert.equal(Number(jobs[0]!.count), 0);
  const events = await sqlRows(
    `SELECT id FROM job_events WHERE event = 'assistant.pending_action.expired' AND payload->>'pending_action_id' = $1`,
    [pending.id],
  );
  assert.ok(events.length >= 1);
});

test('pending-action-lifecycle: ошибка выполнения при confirm — failed, job не создан, 409 PENDING_ACTION_FAILED', { skip }, async (t) => {
  await resetDatabase();
  const runtime = await createRuntime({ FAKE_ASSISTANT_MODE: 'read_then_write' });
  t.after(() => runtime.close());
  const app = runtime.app;
  const token = await login(app, TEST_AUTHOR);
  const pending = await createPending(app, token);

  const argsRows = await sqlRows<{ args: { template_id: string } }>(
    `SELECT args FROM assistant_pending_actions WHERE id = $1`,
    [pending.id],
  );
  const templateId = argsRows[0]!.args.template_id;
  await sqlRows(`UPDATE templates SET status = 'archived' WHERE id = $1`, [templateId]);
  try {
    const confirm = await http(app, {
      method: 'POST',
      url: `/v1/assistant/confirmations/${pending.id}`,
      token,
      payload: { decision: 'confirm' },
    });
    assert.equal(confirm.status, 409, JSON.stringify(confirm.body));
    assert.equal(confirm.body.error.code, 'PENDING_ACTION_FAILED');
    const rows = await sqlRows<{ status: string }>(`SELECT status FROM assistant_pending_actions WHERE id = $1`, [
      pending.id,
    ]);
    assert.equal(rows[0]!.status, 'failed');
    const jobs = await sqlRows<{ count: string }>(`SELECT count(*) AS count FROM jobs`);
    assert.equal(Number(jobs[0]!.count), 0);
    const again = await http(app, {
      method: 'POST',
      url: `/v1/assistant/confirmations/${pending.id}`,
      token,
      payload: { decision: 'confirm' },
    });
    assert.equal(again.status, 409);
    assert.notEqual(again.body.error.code, 'PENDING_ACTION_NOT_FOUND');
  } finally {
    await sqlRows(`UPDATE templates SET status = 'active' WHERE id = $1`, [templateId]);
  }
});
