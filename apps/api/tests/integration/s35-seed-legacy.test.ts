import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import {
  createJob,
  createRuntime,
  hasDatabase,
  http,
  login,
  resetDatabase,
  TEST_AUTHOR,
  TEST_OWNER,
} from '../support/harness';
import { SEED_TEMPLATE_IDS } from '../../src/seed/seed-data';

const skip = !hasDatabase;

test('S3.5 seed/legacy Q-S35-1=B: quote→quote_card active v3, listicle/myth_fact archived; новые job с archived отклоняются', { skip }, async (t) => {
  await resetDatabase();
  const runtime = await createRuntime();
  t.after(() => runtime.close());
  const app = runtime.app;
  const authorToken = await login(app, TEST_AUTHOR);
  const ownerToken = await login(app, TEST_OWNER);

  // author видит только активные 4 типа: seed quote_card + quote_micro (оба quote_card).
  const authorList = await http(app, { method: 'GET', url: '/v1/templates', token: authorToken });
  assert.equal(authorList.status, 200);
  assert.equal(authorList.body.items.length, 2);
  assert.deepEqual(
    authorList.body.items.map((item: any) => item.id).sort(),
    [SEED_TEMPLATE_IDS.quote_card, SEED_TEMPLATE_IDS.quote_micro].sort(),
  );
  assert.ok(authorList.body.items.every((item: any) => item.composition_type === 'quote_card'));

  // owner видит archived seed-шаблоны и их историю версий.
  const archivedList = await http(app, {
    method: 'GET',
    url: '/v1/templates?status=archived',
    token: ownerToken,
  });
  assert.equal(archivedList.status, 200);
  const archivedIds = archivedList.body.items.map((item: any) => item.id).sort();
  assert.deepEqual(archivedIds, [SEED_TEMPLATE_IDS.listicle, SEED_TEMPLATE_IDS.myth_fact].sort());

  for (const archivedId of [SEED_TEMPLATE_IDS.listicle, SEED_TEMPLATE_IDS.myth_fact]) {
    const authorCard = await http(app, { method: 'GET', url: `/v1/templates/${archivedId}`, token: authorToken });
    assert.equal(authorCard.status, 404, 'archived не отдаётся author');
    const ownerVersions = await http(app, {
      method: 'GET',
      url: `/v1/templates/${archivedId}/versions`,
      token: ownerToken,
    });
    assert.equal(ownerVersions.status, 200, 'история версий archived читаема owner-ом');
    assert.ok(ownerVersions.body.items.length >= 1);
  }

  // quote_card/quote_micro → новая активная версия quote_card (v3), старые версии не переписаны.
  for (const seedId of [SEED_TEMPLATE_IDS.quote_card, SEED_TEMPLATE_IDS.quote_micro]) {
    const versions = await http(app, {
      method: 'GET',
      url: `/v1/templates/${seedId}/versions`,
      token: ownerToken,
    });
    assert.equal(versions.status, 200);
    const v2 = versions.body.items.find((item: any) => item.version === 'v2');
    const v3 = versions.body.items.find((item: any) => item.version === 'v3');
    assert.ok(v2, 'старая v2 осталась читаемой');
    assert.equal(v2.composition_type, undefined, 'старая v2 не переписана конфигом S3.5');
    assert.ok(v3, 'новая v3 создана');
    assert.equal(v3.composition_type, 'quote_card');
    assert.equal(v3.design_code_version, 'design-code.v1');
    assert.equal(v3.status, 'active');
    assert.equal(v3.slots.every((slot: any) => slot.kind === 'text'), true);
    assert.ok(v3.composition.scenes.length >= 3 && v3.composition.scenes.length <= 6);
    assert.equal(v3.composition.timing_source, 'template');
    assert.ok(v3.composition.scenes.every((scene: any) => scene.background.type === 'color'));
  }
  const quoteCard = await http(app, {
    method: 'GET',
    url: `/v1/templates/${SEED_TEMPLATE_IDS.quote_card}`,
    token: authorToken,
  });
  assert.equal(quoteCard.status, 200);
  assert.equal(quoteCard.body.composition_type, 'quote_card');
  assert.equal(quoteCard.body.version, 'v3');

  // Новые job с archived не создаются (явный TEMPLATE_INCOMPATIBLE); job/draft не появляются.
  for (const archivedId of [SEED_TEMPLATE_IDS.listicle, SEED_TEMPLATE_IDS.myth_fact]) {
    const job = await createJob(app, authorToken, archivedId, randomUUID());
    assert.equal(job.status, 422, JSON.stringify(job.body));
    assert.equal(job.body.error.code, 'TEMPLATE_INCOMPATIBLE');
  }
  const jobs = await http(app, { method: 'GET', url: '/v1/jobs', token: authorToken });
  assert.equal(jobs.status, 200);
  assert.equal(jobs.body.items.length, 0, 'job с archived не создан');
});
