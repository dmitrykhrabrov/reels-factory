import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import {
  completeScriptFlow,
  createLegacyJob,
  createRuntime,
  hasDatabase,
  http,
  login,
  resetDatabase,
  TEST_AUTHOR,
  TEST_OWNER,
  waitForJob,
} from '../support/harness';
import { SEED_TEMPLATE_IDS } from '../../src/seed/seed-data';

const skip = !hasDatabase;

test('s1-regression: S1 endpoints/снимок/события/метрики работают, S2-поля аддитивны', { skip }, async (t) => {
  await resetDatabase();
  const runtime = await createRuntime();
  t.after(() => runtime.close());
  const app = runtime.app;
  const authorToken = await login(app, TEST_AUTHOR);
  const ownerToken = await login(app, TEST_OWNER);

  const me = await http(app, { method: 'GET', url: '/v1/me', token: authorToken });
  assert.equal(me.status, 200);
  const profile = await http(app, { method: 'GET', url: '/v1/profile', token: authorToken });
  assert.equal(profile.status, 200);
  const templates = await http(app, { method: 'GET', url: '/v1/templates', token: authorToken });
  assert.equal(templates.status, 200);
  // S3.5 Q-S35-1=B: активны только seed quote_card/quote_micro (4 типа).
  assert.ok(templates.body.items.length >= 2);

  const templateId = SEED_TEMPLATE_IDS.quote_card;
  const created = await createLegacyJob(app, authorToken, templateId, randomUUID());
  assert.equal(created.status, 202, JSON.stringify(created.body));
  const jobId = created.body.job_id as string;
  const awaiting = await waitForJob(app, authorToken, jobId, ['awaiting_selection']);
  assert.equal(awaiting.parent_job_id, null);
  assert.equal(awaiting.selected_idea_id, null);
  assert.ok(awaiting.ideas.length >= 1);

  const select = await http(app, {
    method: 'POST',
    url: `/v1/jobs/${jobId}/select-idea`,
    token: authorToken,
    headers: { 'idempotency-key': randomUUID() },
    payload: { idea_id: awaiting.ideas[0].idea_id },
  });
  assert.equal(select.status, 202, JSON.stringify(select.body));
  const awaitingScript = await waitForJob(app, authorToken, jobId, ['awaiting_script', 'failed']);
  assert.equal(awaitingScript.status, 'awaiting_script');
  const done = await completeScriptFlow(app, authorToken, jobId);
  assert.equal(done.status, 'succeeded');
  assert.equal(done.parent_job_id, null);
  assert.ok(done.selected_script_variant_id && done.storyboard);
  assert.ok(done.usage.cost_usd >= 0);

  const events = await http(app, { method: 'GET', url: `/v1/jobs/${jobId}/events`, token: ownerToken });
  assert.equal(events.status, 200);
  assert.ok(events.body.items.some((event: any) => event.event === 'job.created'));
  assert.ok(events.body.items.some((event: any) => event.event === 'job.succeeded'));

  const list = await http(app, { method: 'GET', url: '/v1/jobs', token: authorToken });
  assert.equal(list.status, 200);
  assert.equal(list.body.items[0].id, jobId);
  assert.equal(list.body.items[0].parent_job_id, null);

  const metrics = await http(app, {
    method: 'GET',
    url: `/v1/admin/metrics?from=${encodeURIComponent(new Date(Date.now() - 3600_000).toISOString())}&to=${encodeURIComponent(
      new Date(Date.now() + 60_000).toISOString(),
    )}`,
    token: ownerToken,
  });
  assert.equal(metrics.status, 200);
  assert.equal(metrics.body.runs, 1);
  assert.equal(metrics.body.succeeded, 1);
  assert.equal(metrics.body.success_rate, null);
  assert.equal(metrics.body.latency_ms.render, null);
  assert.ok(metrics.body.assistant && typeof metrics.body.assistant.turns === 'number');
  assert.ok(metrics.body.rag && typeof metrics.body.rag.searches === 'number');

  const ready = await http(app, { method: 'GET', url: '/health/ready' });
  assert.equal(ready.status, 200, JSON.stringify(ready.body));
  assert.equal(ready.body.checks.database, 'ok');
  assert.equal(ready.body.checks.migrations, 'ok');
  assert.equal(ready.body.checks.queue, 'ok');
  assert.equal(ready.body.checks.embeddings, 'ok');
  assert.equal(ready.body.checks.s3, 'ok');
});
