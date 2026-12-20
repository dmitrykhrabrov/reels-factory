import test from 'node:test';
import assert from 'node:assert/strict';
import { Client } from 'pg';
import {
  activeScriptVariant,
  createLegacyJob,
  createRuntime,
  hasDatabase,
  http,
  jobPayload,
  login,
  resetDatabase,
  selectScriptVariant,
  TEST_AUTHOR,
  TEST_OWNER,
  testDatabaseUrl,
  waitForJob,
} from '../support/harness';
import { SEED_TEMPLATE_IDS } from '../../src/seed/seed-data';

const skip = !hasDatabase;

test('auth, роли, профиль, шаблоны, конверт ошибок, health', { skip }, async (t) => {
  await resetDatabase();
  const runtime = await createRuntime();
  t.after(() => runtime.close());
  const app = runtime.app;

  const authorToken = await login(app, TEST_AUTHOR);
  const ownerToken = await login(app, TEST_OWNER);

  const wrong = await http(app, {
    method: 'POST',
    url: '/v1/auth/login',
    payload: { email: TEST_AUTHOR.email, password: 'wrong-password' },
  });
  assert.equal(wrong.status, 401);
  assert.equal(wrong.body.error.code, 'UNAUTHORIZED');
  assert.ok(wrong.body.error.trace_id);
  assert.equal(wrong.body.error.message, 'Неверный email или пароль');

  const me = await http(app, { method: 'GET', url: '/v1/me', token: authorToken });
  assert.equal(me.status, 200);
  assert.equal(me.body.email, TEST_AUTHOR.email);
  assert.equal(me.body.role, 'author');
  assert.equal(me.body.profile_id, '00000000-0000-4000-8000-000000000001');

  const noAuth = await http(app, { method: 'GET', url: '/v1/jobs' });
  assert.equal(noAuth.status, 401);
  assert.equal(noAuth.body.error.code, 'UNAUTHORIZED');
  assert.ok(noAuth.body.error.trace_id);

  const forbiddenMetrics = await http(app, { method: 'GET', url: '/v1/admin/metrics', token: authorToken });
  assert.equal(forbiddenMetrics.status, 403);
  assert.equal(forbiddenMetrics.body.error.code, 'FORBIDDEN');
  const ownerMetrics = await http(app, { method: 'GET', url: '/v1/admin/metrics', token: ownerToken });
  assert.equal(ownerMetrics.status, 200);
  assert.equal(ownerMetrics.body.success_rate, null);
  assert.equal(ownerMetrics.body.latency_ms.render, null);

  const unknown = await http(app, { method: 'POST', url: '/v1/register', payload: {} });
  assert.equal(unknown.status, 404);
  assert.equal(unknown.body.error.code, 'NOT_FOUND');
  assert.ok(unknown.body.error.trace_id);

  const profile = await http(app, { method: 'GET', url: '/v1/profile', token: authorToken });
  assert.equal(profile.status, 200);
  assert.equal(profile.body.name, 'Психология');
  assert.equal(profile.body.scales.length, 4);
  assert.deepEqual(
    profile.body.scales.map((scale: any) => scale.key),
    ['temperature', 'humor', 'harshness', 'formality'],
  );
  assert.deepEqual(
    profile.body.active_prompts.map((p: any) => p.kind),
    ['system', 'invariants', 'profile', 'design_code'],
  );
  for (const scale of profile.body.scales) {
    assert.ok(scale.label && scale.description, `у шкалы ${scale.key} есть подпись и описание`);
    assert.ok(scale.minLabel && scale.midLabel && scale.maxLabel, `у шкалы ${scale.key} описаны края и середина`);
  }
  assert.deepEqual(profile.body.defaults, {
    temperature: 0.7,
    humor: 2,
    harshness: 2,
    formality: 2,
  });
  assert.equal(profile.body.limits.temperature.max, 1);
  assert.equal(profile.body.limits.humor.min, 1);
  assert.equal(profile.body.limits.humor.max, 3);

  const templates = await http(app, { method: 'GET', url: '/v1/templates', token: authorToken });
  assert.equal(templates.status, 200);
  // S3.5 Q-S35-1=B + fix-03d F-01 C: listicle_3/myth_fact архивированы; active — 5 шаблонов
  // 4 типов (quote_card ×2 + photo_slideshow + meme_caption + author_intro_memes).
  // Media-RAG (ADR-025): аддитивно 4 активных шаблона llm_tools (по одному на тип).
  assert.equal(templates.body.items.length, 9);
  const first = templates.body.items[0];
  const card = await http(app, { method: 'GET', url: `/v1/templates/${first.id}`, token: authorToken });
  assert.equal(card.status, 200);
  for (const key of ['id', 'title', 'description', 'category', 'style', 'duration_sec', 'slots', 'schema', 'status', 'version', 'rights']) {
    assert.ok(key in card.body, `в карточке шаблона есть ${key}`);
  }
  const missingTemplate = await http(app, {
    method: 'GET',
    url: '/v1/templates/00000000-0000-4000-8000-00000000ffff',
    token: authorToken,
  });
  assert.equal(missingTemplate.status, 404);

  const templateId = first.id;
  const withProfileId = await http(app, {
    method: 'POST',
    url: '/v1/jobs',
    token: authorToken,
    headers: { 'idempotency-key': 'profile-id-test' },
    payload: { ...jobPayload(templateId), profile_id: '00000000-0000-4000-8000-000000000001' },
  });
  assert.equal(withProfileId.status, 400);
  assert.equal(withProfileId.body.error.code, 'VALIDATION_ERROR');

  const badTemperature = await http(app, {
    method: 'POST',
    url: '/v1/jobs',
    token: authorToken,
    headers: { 'idempotency-key': 'temperature-test' },
    payload: jobPayload(templateId, { settings: { temperature: 1.5 } }),
  });
  assert.equal(badTemperature.status, 400);
  assert.equal(badTemperature.body.error.code, 'VALIDATION_ERROR');

  const noKey = await http(app, {
    method: 'POST',
    url: '/v1/jobs',
    token: authorToken,
    payload: jobPayload(templateId),
  });
  assert.equal(noKey.status, 400);
  assert.equal(noKey.body.error.code, 'VALIDATION_ERROR');

  const jobsAfterInvalid = await http(app, { method: 'GET', url: '/v1/jobs', token: authorToken });
  assert.equal(jobsAfterInvalid.body.items.length, 0);

  const live = await http(app, { method: 'GET', url: '/health/live' });
  assert.equal(live.status, 200);
  assert.equal(live.body.status, 'ok');
  const ready = await http(app, { method: 'GET', url: '/health/ready' });
  assert.equal(ready.status, 200);
  assert.equal(ready.body.status, 'ok');
  assert.equal(ready.body.commit, '0123456789abcdef0123456789abcdef01234567');
  assert.equal(ready.body.checks.database, 'ok');
  assert.equal(ready.body.checks.queue, 'ok');
  assert.equal(ready.body.checks.migrations, 'ok');
  assert.equal(ready.body.worker.online, true);

  // Worker heartbeat: таблица worker_heartbeats, WORKER_ID из env, upsert без дублей.
  const heartbeatClient = new Client({ connectionString: testDatabaseUrl() });
  await heartbeatClient.connect();
  try {
    const before = await heartbeatClient.query(
      'SELECT worker_id, metadata FROM worker_heartbeats WHERE worker_id = $1',
      ['reels-worker-test'],
    );
    assert.equal(before.rowCount, 1);
    assert.equal(before.rows[0].metadata.commit, '0123456789abcdef0123456789abcdef01234567');
    // Даём periodic-heartbeat отработать: запись должна обновиться, а не размножиться.
    await new Promise((resolve) => setTimeout(resolve, 700));
    const after = await heartbeatClient.query('SELECT worker_id FROM worker_heartbeats');
    assert.equal(after.rowCount, 1);
    assert.equal(after.rows[0].worker_id, 'reels-worker-test');
  } finally {
    await heartbeatClient.end();
  }
});

test('job lifecycle: идемпотентность, выбор, события, метрики, курсор, изоляция профиля', { skip }, async (t) => {
  await resetDatabase();
  const runtime = await createRuntime();
  t.after(() => runtime.close());
  const app = runtime.app;
  const token = await login(app, TEST_AUTHOR);
  const ownerToken = await login(app, TEST_OWNER);
  // S1-контракт старого job: старый шаблон допустим только для уже созданного job.
  const templateId = SEED_TEMPLATE_IDS.quote_card;
  const templateCard = await http(app, { method: 'GET', url: `/v1/templates/${templateId}`, token });
  const sceneCount = templateCard.body.scene_count as number;
  const templateDuration = templateCard.body.duration_sec as number;

  const created = await createLegacyJob(app, token, templateId, 'job-k1');
  assert.equal(created.status, 202);
  assert.equal(created.body.status, 'queued');
  assert.ok(created.body.job_id);
  assert.ok(created.body.trace_id);
  const jobId = created.body.job_id;
  const traceId = created.body.trace_id;

  const replay = await createLegacyJob(app, token, templateId, 'job-k1');
  assert.equal(replay.status, 202);
  assert.equal(replay.body.job_id, jobId);
  assert.equal(replay.body.trace_id, traceId);

  const conflict = await createLegacyJob(app, token, templateId, 'job-k1', { topic: 'Другая тема' });
  assert.equal(conflict.status, 409);
  assert.equal(conflict.body.error.code, 'IDEMPOTENCY_CONFLICT');

  const listBefore = await http(app, { method: 'GET', url: '/v1/jobs', token });
  assert.equal(listBefore.body.items.length, 1);
  assert.equal(listBefore.body.items[0].id, jobId);

  const awaiting = await waitForJob(app, token, jobId, ['awaiting_selection', 'failed']);
  assert.equal(awaiting.status, 'awaiting_selection');
  assert.ok(awaiting.ideas.length >= 1 && awaiting.ideas.length <= 3);
  for (const idea of awaiting.ideas) {
    assert.ok(idea.idea_id && idea.title && idea.hook && idea.angle && idea.summary);
    assert.ok(Array.isArray(idea.source_refs));
    assert.ok(idea.source_refs.length === 0 || idea.source_refs.every((r: string) => r === 'https://example.org/help'));
  }
  assert.equal(awaiting.profile_id, '00000000-0000-4000-8000-000000000001');
  assert.equal(awaiting.trace_id, traceId);
  assert.equal(awaiting.selected_idea_id, null);
  assert.equal(awaiting.template.id, templateId);
  assert.equal(awaiting.template.version, templateCard.body.version);
  assert.equal(awaiting.settings.temperature, 0.7);
  assert.equal(awaiting.prompt_versions.length, 4);
  assert.equal(awaiting.input.topic, jobPayload(templateId).topic);
  assert.equal(awaiting.model, 'fake-llm');
  assert.equal(awaiting.script, undefined);
  assert.equal(awaiting.storyboard, undefined);

  const ideaId = awaiting.ideas[0].idea_id;
  const selection = await http(app, {
    method: 'POST',
    url: `/v1/jobs/${jobId}/select-idea`,
    token,
    headers: { 'idempotency-key': 'sel-k1' },
    payload: { idea_id: ideaId },
  });
  assert.equal(selection.status, 202);
  assert.equal(selection.body.job_id, jobId);
  assert.equal(selection.body.trace_id, traceId);

  const replaySelection = await http(app, {
    method: 'POST',
    url: `/v1/jobs/${jobId}/select-idea`,
    token,
    headers: { 'idempotency-key': 'sel-k1' },
    payload: { idea_id: ideaId },
  });
  assert.equal(replaySelection.status, 202);
  assert.equal(replaySelection.body.trace_id, traceId);

  // F-08: после выбора идеи worker генерирует 2 slot-ready-варианта и
  // останавливается на awaiting_script; storyboard до выбора не стартует.
  const scriptJob = await waitForJob(app, token, jobId, ['awaiting_script', 'failed']);
  assert.equal(scriptJob.status, 'awaiting_script');
  assert.equal(scriptJob.storyboard, undefined);
  assert.equal(scriptJob.selected_script_variant_id, null);
  assert.equal(scriptJob.revision_count, 0);
  assert.equal(scriptJob.script_variants.length, 2);
  assert.deepEqual(scriptJob.script_variants.map((v: any) => v.ordinal).sort(), [1, 2]);
  for (const variant of scriptJob.script_variants) {
    assert.equal(variant.version, 1);
    assert.equal(variant.source, 'generation');
    assert.equal(variant.status, 'active');
    assert.equal(variant.parent_id, null);
    assert.ok(Array.isArray(variant.content.slots) && variant.content.slots.length >= 1);
  }
  const chosenVariant = activeScriptVariant(scriptJob);
  const scriptSelection = await selectScriptVariant(app, token, jobId, chosenVariant.id, 'sel-script-k1');
  assert.equal(scriptSelection.status, 202);
  assert.equal(scriptSelection.body.status, 'processing');
  const replayScriptSelection = await selectScriptVariant(app, token, jobId, chosenVariant.id, 'sel-script-k1');
  assert.equal(replayScriptSelection.status, 202);
  assert.equal(replayScriptSelection.body.trace_id, traceId);

  const finalJob = await waitForJob(app, token, jobId, ['succeeded', 'failed']);
  assert.equal(finalJob.status, 'succeeded');
  assert.equal(finalJob.selected_idea_id, ideaId);
  assert.equal(finalJob.selected_idea.idea_id, ideaId);
  assert.equal(finalJob.selected_script_variant_id, chosenVariant.id);
  assert.equal(finalJob.script, undefined);
  const selectedVariant = finalJob.script_variants.find((v: any) => v.id === chosenVariant.id);
  assert.equal(selectedVariant.status, 'selected');
  const totalDuration = finalJob.storyboard.scenes.reduce((sum: number, s: any) => sum + s.duration_sec, 0);
  assert.ok(totalDuration <= Math.min(30, templateDuration) + 1e-6, 'длительность раскадровки в пределах шаблона и 30 секунд');
  assert.ok(finalJob.storyboard.template_id === templateId);
  assert.equal(finalJob.storyboard.template_version, templateCard.body.version);
  assert.equal(finalJob.storyboard.scenes.length, sceneCount);
  assert.ok(finalJob.storyboard.slots.length >= 1);
  // F-08: backend mapping использует слоты выбранного slot-ready-варианта.
  for (const slot of finalJob.storyboard.slots) {
    const fromScript = chosenVariant.content.slots.find((s: any) => s.slot_id === slot.slot_id);
    assert.ok(fromScript, `слот ${slot.slot_id} есть в выбранном варианте`);
    assert.equal(slot.content, fromScript.content);
  }
  assert.deepEqual(awaiting.input, finalJob.input);
  assert.deepEqual(awaiting.settings, finalJob.settings);
  assert.deepEqual(awaiting.prompt_versions, finalJob.prompt_versions);

  // Идемпотентный реплей select-script после завершения и конфликт другого ключа.
  const replayScriptAfterSucceeded = await selectScriptVariant(app, token, jobId, chosenVariant.id, 'sel-script-k1');
  assert.equal(replayScriptAfterSucceeded.status, 202);
  assert.equal(replayScriptAfterSucceeded.body.status, 'succeeded');
  const scriptConflict = await selectScriptVariant(app, token, jobId, chosenVariant.id, 'sel-script-k2');
  assert.equal(scriptConflict.status, 409);
  assert.equal(scriptConflict.body.error.code, 'JOB_STATE_CONFLICT');

  const replayAfterSucceeded = await http(app, {
    method: 'POST',
    url: `/v1/jobs/${jobId}/select-idea`,
    token,
    headers: { 'idempotency-key': 'sel-k1' },
    payload: { idea_id: ideaId },
  });
  assert.equal(replayAfterSucceeded.status, 202);
  assert.equal(replayAfterSucceeded.body.status, 'succeeded');
  assert.equal(replayAfterSucceeded.body.trace_id, traceId);

  const otherKey = await http(app, {
    method: 'POST',
    url: `/v1/jobs/${jobId}/select-idea`,
    token,
    headers: { 'idempotency-key': 'sel-k2' },
    payload: { idea_id: ideaId },
  });
  assert.equal(otherKey.status, 409);
  assert.equal(otherKey.body.error.code, 'JOB_STATE_CONFLICT');

  if (awaiting.ideas.length > 1) {
    const otherIdea = await http(app, {
      method: 'POST',
      url: `/v1/jobs/${jobId}/select-idea`,
      token,
      headers: { 'idempotency-key': 'sel-k1' },
      payload: { idea_id: awaiting.ideas[1].idea_id },
    });
    assert.equal(otherIdea.status, 409);
    assert.equal(otherIdea.body.error.code, 'IDEMPOTENCY_CONFLICT');
  }

  const authorEvents = await http(app, { method: 'GET', url: `/v1/jobs/${jobId}/events`, token });
  assert.equal(authorEvents.status, 403);
  const events = await http(app, { method: 'GET', url: `/v1/jobs/${jobId}/events`, token: ownerToken });
  assert.equal(events.status, 200);
  const names = events.body.items.map((e: any) => e.event);
  for (const required of [
    'job.created',
    'job.enqueued',
    'job.started',
    'stage.started',
    'ai.request',
    'ai.response',
    'validation.result',
    'job.status_changed',
    'idea.selected',
    'script.generated',
    'script.selected',
    'job.succeeded',
  ]) {
    assert.ok(names.includes(required), `событие ${required} должно быть`);
  }
  assert.equal(names.filter((n: string) => n === 'idea.selected').length, 1);
  assert.equal(names.filter((n: string) => n === 'script.generated').length, 1);
  assert.equal(names.filter((n: string) => n === 'script.selected').length, 1);
  assert.equal(names.filter((n: string) => n === 'job.succeeded').length, 1);
  assert.ok(events.body.items.every((e: any) => e.trace_id === traceId));
  assert.ok(events.body.items.every((e: any) => !JSON.stringify(e.payload ?? {}).includes('[SYSTEM]')));
  const yes = events.body.items.find((e: any) => e.event === 'job.succeeded');
  assert.deepEqual(yes.payload.prompt_versions, awaiting.prompt_versions);
  assert.equal(yes.payload.model, 'fake-llm');

  const metrics = await http(app, {
    method: 'GET',
    url: `/v1/admin/metrics?from=${encodeURIComponent(new Date(Date.now() - 3600_000).toISOString())}&to=${encodeURIComponent(new Date(Date.now() + 60_000).toISOString())}`,
    token: ownerToken,
  });
  assert.equal(metrics.status, 200);
  assert.equal(metrics.body.runs, 1);
  assert.equal(metrics.body.succeeded, 1);
  assert.equal(metrics.body.failed, 0);
  assert.equal(metrics.body.completion_rate, 1);
  assert.equal(metrics.body.error_rate, 0);
  assert.equal(metrics.body.success_rate, null);
  assert.equal(metrics.body.acceptance_rate, null);
  assert.equal(metrics.body.rework, null);
  assert.equal(metrics.body.latency_ms.render, null);
  assert.equal(metrics.body.latency_ms.end_to_end.n, 1);
  assert.equal(metrics.body.cost_usd.per_succeeded, metrics.body.cost_usd.total);
  assert.equal(metrics.body.cost_usd.per_generated, null);

  // Второй job для курсора/фильтра.
  const second = await createLegacyJob(app, token, templateId, 'job-k2', { topic: 'Вторая тема для курсора' });
  assert.equal(second.status, 202);
  await waitForJob(app, token, second.body.job_id, ['awaiting_selection', 'failed']);

  const page1 = await http(app, { method: 'GET', url: '/v1/jobs?limit=1', token });
  assert.equal(page1.status, 200);
  assert.equal(page1.body.items.length, 1);
  assert.ok(page1.body.next_cursor);
  const page2 = await http(app, {
    method: 'GET',
    url: `/v1/jobs?limit=1&cursor=${encodeURIComponent(page1.body.next_cursor)}`,
    token,
  });
  assert.equal(page2.body.items.length, 1);
  assert.notEqual(page2.body.items[0].id, page1.body.items[0].id);
  const onlyAwaiting = await http(app, { method: 'GET', url: '/v1/jobs?status=awaiting_selection', token });
  assert.ok(onlyAwaiting.body.items.every((j: any) => j.status === 'awaiting_selection'));
  const onlySucceeded = await http(app, { method: 'GET', url: '/v1/jobs?status=succeeded', token });
  assert.equal(onlySucceeded.body.items.length, 1);
  const badQuery = await http(app, { method: 'GET', url: '/v1/jobs?profile_id=00000000-0000-4000-8000-000000000001', token });
  assert.equal(badQuery.status, 400);

  // Изоляция профиля: второй профиль и его owner в тестовой БД.
  const otherProfileId = '00000000-0000-4000-8000-000000000099';
  const otherEmail = 'other-owner@example.org';
  const { hashPassword } = await import('../../src/auth/password');
  const hash = await hashPassword('other-test-password');
  const pgClient = new Client({ connectionString: testDatabaseUrl() });
  await pgClient.connect();
  try {
    await pgClient.query('INSERT INTO profiles (id, name) VALUES ($1, $2)', [otherProfileId, 'Другой профиль']);
    await pgClient.query(
      'INSERT INTO users (email, password_hash, role, profile_id) VALUES ($1, $2, $3, $4)',
      [otherEmail, hash, 'owner', otherProfileId],
    );
  } finally {
    await pgClient.end();
  }
  const otherToken = await login(app, { email: otherEmail, password: 'other-test-password' });
  const foreignJob = await http(app, { method: 'GET', url: `/v1/jobs/${jobId}`, token: otherToken });
  assert.equal(foreignJob.status, 404);
  const foreignEvents = await http(app, { method: 'GET', url: `/v1/jobs/${jobId}/events`, token: otherToken });
  assert.equal(foreignEvents.status, 404);
  const foreignSelect = await http(app, {
    method: 'POST',
    url: `/v1/jobs/${jobId}/select-idea`,
    token: otherToken,
    headers: { 'idempotency-key': 'foreign-sel' },
    payload: { idea_id: ideaId },
  });
  assert.equal(foreignSelect.status, 404);
  const foreignList = await http(app, { method: 'GET', url: '/v1/jobs', token: otherToken });
  assert.equal(foreignList.body.items.length, 0);
  const foreignTemplates = await http(app, { method: 'GET', url: '/v1/templates', token: otherToken });
  assert.equal(foreignTemplates.body.items.length, 0);
});
