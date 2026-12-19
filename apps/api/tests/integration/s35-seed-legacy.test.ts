import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { drizzle } from 'drizzle-orm/node-postgres';
import { Pool } from 'pg';
import {
  createJob,
  createRuntime,
  hasDatabase,
  http,
  login,
  resetDatabase,
  TEST_AUTHOR,
  TEST_OWNER,
  testDatabaseUrl,
} from '../support/harness';
import { sqlRows } from '../support/rag-fixtures';
import * as schema from '../../src/database/schema';
import { seedDatabase } from '../../src/seed/seed';
import { SEED_TEMPLATE_IDS } from '../../src/seed/seed-data';

const skip = !hasDatabase;

test('S3.5 seed/legacy Q-S35-1=B + F-05/B2: quote→quote_card active v5 (maxChars 30/81/59/42), v2–v4 история; listicle/myth_fact archived; новые job с archived отклоняются', { skip }, async (t) => {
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

  // quote_card/quote_micro → активная версия quote_card (v5) с реалистичными
  // maxChars; v2–v4 остаются неизменяемой историей с прежними бюджетами.
  for (const seedId of [SEED_TEMPLATE_IDS.quote_card, SEED_TEMPLATE_IDS.quote_micro]) {
    const versions = await http(app, {
      method: 'GET',
      url: `/v1/templates/${seedId}/versions`,
      token: ownerToken,
    });
    assert.equal(versions.status, 200);
    const v2 = versions.body.items.find((item: any) => item.version === 'v2');
    const v3 = versions.body.items.find((item: any) => item.version === 'v3');
    const v4 = versions.body.items.find((item: any) => item.version === 'v4');
    const v5 = versions.body.items.find((item: any) => item.version === 'v5');
    assert.ok(v2, 'старая v2 осталась читаемой');
    assert.equal(v2.composition_type, undefined, 'старая v2 не переписана конфигом S3.5');
    assert.ok(v3, 'v3 создана');
    assert.ok(v4, 'v4 (история) сохранена');
    assert.ok(v5, 'новая v5 создана');
    assert.equal(v4.slots.find((slot: any) => slot.id === 'hook_text')?.maxChars, 13, 'v4 не переписана');
    assert.equal(v4.slots.find((slot: any) => slot.id === 'cta')?.maxChars, 20, 'v4 не переписана');
    assert.equal(v5.composition_type, 'quote_card');
    assert.equal(v5.design_code_version, 'design-code.v1');
    assert.equal(v5.status, 'active');
    assert.equal(v5.slots.every((slot: any) => slot.kind === 'text'), true);
    assert.ok(v5.composition.scenes.length >= 3 && v5.composition.scenes.length <= 6);
    assert.equal(v5.composition.timing_source, 'template');
    assert.ok(v5.composition.scenes.every((scene: any) => scene.background.type === 'color'));
    const hookSlot = v5.slots.find((slot: any) => slot.id === 'hook_text');
    const quoteSlot = v5.slots.find((slot: any) => slot.id === 'quote_text');
    const ctaSlot = v5.slots.find((slot: any) => slot.id === 'cta');
    assert.equal(hookSlot?.maxChars, 30, 'maxChars hook v5');
    assert.equal(quoteSlot?.maxChars, 81, 'maxChars quote v5');
    assert.equal(ctaSlot?.maxChars, 42, 'maxChars cta v5');
    if (seedId === SEED_TEMPLATE_IDS.quote_card) {
      assert.equal(v5.slots.find((slot: any) => slot.id === 'source_note')?.maxChars, 59, 'maxChars source v5');
    }
  }
  const quoteCard = await http(app, {
    method: 'GET',
    url: `/v1/templates/${SEED_TEMPLATE_IDS.quote_card}`,
    token: authorToken,
  });
  assert.equal(quoteCard.status, 200);
  assert.equal(quoteCard.body.composition_type, 'quote_card');
  assert.equal(quoteCard.body.version, 'v5');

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

test(
  'F-05/B2: штатный seed активирует v5 поверх v4, v2–v4 не переписывает и идемпотентен',
  { skip },
  async () => {
    await resetDatabase();
    const ids = [SEED_TEMPLATE_IDS.quote_card, SEED_TEMPLATE_IDS.quote_micro];
    // Симулируем production до B2: активна v4, снимков v5 ещё нет.
    await sqlRows(
      `DELETE FROM template_versions WHERE version = 'v5' AND template_id = ANY($1::uuid[])`,
      [ids],
    );
    await sqlRows(
      `UPDATE templates t
          SET version = 'v4',
              slots = (SELECT v.spec->'slots' FROM template_versions v WHERE v.template_id = t.id AND v.version = 'v4')
        WHERE t.id = ANY($1::uuid[])`,
      [ids],
    );
    const before = await sqlRows<{ version: string }>('SELECT version FROM templates WHERE id = $1', [
      SEED_TEMPLATE_IDS.quote_card,
    ]);
    assert.equal(before[0]?.version, 'v4', 'подготовлено состояние до B2');

    const seedOnce = async () => {
      const pool = new Pool({ connectionString: testDatabaseUrl(), max: 1 });
      try {
        await seedDatabase(drizzle(pool, { schema }), {
          ownerEmail: TEST_OWNER.email,
          ownerPassword: TEST_OWNER.password,
          authorEmail: TEST_AUTHOR.email,
          authorPassword: TEST_AUTHOR.password,
        });
      } finally {
        await pool.end();
      }
    };
    // Два прогона подряд: активация v5 и отсутствие дублей/перезаписи истории.
    await seedOnce();
    await seedOnce();

    for (const id of ids) {
      const versions = await sqlRows<{
        version: string;
        spec: { slots: Array<{ id: string; maxChars?: number }>; composition_type?: string };
      }>('SELECT version, spec FROM template_versions WHERE template_id = $1 ORDER BY version', [id]);
      assert.deepEqual(
        versions.map((item) => item.version),
        ['v2', 'v3', 'v4', 'v5'],
        'повторный seed не создаёт дублей версий',
      );
      const hook = (version: string) =>
        versions
          .find((item) => item.version === version)!
          .spec.slots.find((slot) => slot.id === 'hook_text')?.maxChars;
      assert.equal(hook('v2'), 13, 'v2 сохранена с прежним бюджетом');
      assert.equal(hook('v4'), 13, 'v4 сохранена с прежним бюджетом');
      assert.equal(hook('v5'), 30, 'v5 получила новый бюджет');
      assert.equal(
        versions.find((item) => item.version === 'v2')!.spec.composition_type,
        undefined,
        'v2 не переписана S3.5-конфигом',
      );
    }
    const after = await sqlRows<{ version: string }>('SELECT version FROM templates WHERE id = $1', [
      SEED_TEMPLATE_IDS.quote_card,
    ]);
    assert.equal(after[0]?.version, 'v5', 'активный шаблон переведён на v5');
  },
);
