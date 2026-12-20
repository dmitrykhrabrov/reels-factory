import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import {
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
import { sqlRows } from '../support/rag-fixtures';
import { SEED_TEMPLATE_IDS } from '../../src/seed/seed-data';

const skip = !hasDatabase;
const FAST = {
  AI_RETRY_BASE_MS: '1',
  AI_MAX_ATTEMPTS: '3',
  FAKE_LLM_STAGE: 'script',
  FAKE_LLM_DELAY_MS: '0',
};

async function startScriptJob(
  app: Awaited<ReturnType<typeof createRuntime>>['app'],
  token: string,
  templateId: string,
): Promise<any> {
  const created = await createLegacyJob(app, token, templateId, `f18-${randomUUID()}`);
  assert.equal(created.status, 202, JSON.stringify(created.body));
  const jobId = created.body.job_id as string;
  const awaiting = await waitForJob(app, token, jobId, ['awaiting_selection', 'failed']);
  assert.equal(awaiting.status, 'awaiting_selection', JSON.stringify(awaiting.error ?? null));
  const select = await http(app, {
    method: 'POST',
    url: `/v1/jobs/${jobId}/select-idea`,
    token,
    headers: { 'idempotency-key': `f18-idea-${randomUUID()}` },
    payload: { idea_id: awaiting.ideas[0].idea_id },
  });
  assert.equal(select.status, 202, JSON.stringify(select.body));
  return waitForJob(app, token, jobId, ['awaiting_script', 'failed']);
}

/**
 * F-18/A: адресный repair стадии script — только проблемные слоты, 1 initial +
 * до 2 repair в пределах AI_MAX_ATTEMPTS, полная ревалидация, видимая пометка,
 * стоимость/события/идемпотентность; после лимита — failed без draft/ready.
 */
test(
  'F-18/A: repair_once — оба варианта валидны, patch только проблемных слотов, пометка rounds/slots/issues, события и стоимость',
  { skip },
  async (t) => {
    await resetDatabase();
    const runtime = await createRuntime({
      ...FAST,
      AI_MAX_ATTEMPTS: '2',
      FAKE_LLM_MODE: 'repair_once',
    });
    t.after(() => runtime.close());
    const app = runtime.app;
    const authorToken = await login(app, TEST_AUTHOR);
    const ownerToken = await login(app, TEST_OWNER);

    const scriptJob = await startScriptJob(app, authorToken, SEED_TEMPLATE_IDS.quote_card);
    assert.equal(scriptJob.status, 'awaiting_script', JSON.stringify(scriptJob.error ?? null));
    assert.equal(scriptJob.script_variants.length, 2);
    const variants = scriptJob.script_variants as any[];
    const v1 = variants.find((variant) => variant.ordinal === 1);
    const v2 = variants.find((variant) => variant.ordinal === 2);
    assert.ok(v1 && v2);
    for (const variant of [v1, v2]) {
      assert.ok(variant.repair, `вариант ${variant.ordinal} имеет видимую repair-пометку`);
      assert.equal(variant.repair.rounds, 1);
      assert.ok(variant.repair.slots.length >= 1);
      assert.ok(variant.repair.issues.includes('TEXT_OVERFLOW'));
      const hook = variant.content.slots.find((slot: any) => slot.slot_id === 'hook_text');
      const quote = variant.content.slots.find((slot: any) => slot.slot_id === 'quote_text');
      assert.ok(hook && hook.content.length <= 60);
      assert.ok(quote && quote.content.length <= 120);
      assert.ok(!hook.content.includes('...') && !hook.content.includes('…'), 'без многоточия');
    }
    assert.ok(
      v1.repair.slots.some((slot: any) => slot.variant_ordinal === 1 && slot.slot_id === 'hook_text'),
    );
    assert.ok(
      v2.repair.slots.some((slot: any) => slot.variant_ordinal === 2 && slot.slot_id === 'quote_text'),
    );

    const events = await http(app, { method: 'GET', url: `/v1/jobs/${scriptJob.id}/events`, token: ownerToken });
    assert.equal(events.status, 200, JSON.stringify(events.body));
    const items = events.body.items as any[];
    const names = items.map((event) => event.event);
    assert.ok(names.includes('script.generated'));
    assert.ok(names.includes('script.repair.applied'));
    const repairEvents = items.filter((event) => event.event === 'script.repair.applied');
    assert.equal(repairEvents.length, 1);
    assert.equal(repairEvents[0].payload.round, 1);
    assert.deepEqual(repairEvents[0].payload.variant_ordinals, [1, 2]);
    assert.deepEqual(repairEvents[0].payload.slot_ids, ['hook_text', 'quote_text']);
    assert.ok(repairEvents[0].payload.issue_codes.includes('TEXT_OVERFLOW'));
    const aiRequests = items.filter((event) => event.event === 'ai.request' && event.stage === 'script');
    const aiResponses = items.filter((event) => event.event === 'ai.response' && event.stage === 'script');
    assert.equal(aiRequests.length, 2);
    assert.equal(aiResponses.length, 2);
    assert.equal(aiRequests[0].payload.purpose, 'generation');
    assert.equal(aiRequests[1].payload.purpose, 'repair');
    assert.equal(aiRequests[1].payload.repair_round, 1);
    assert.equal(aiResponses[1].payload.purpose, 'repair');
    assert.equal(aiResponses[1].payload.repair_round, 1);
    const validationEvents = items.filter((event) => event.event === 'validation.result' && event.stage === 'script');
    assert.equal(validationEvents.length, 2);
    assert.equal(validationEvents[0].status, 'failed');
    assert.equal(validationEvents[1].status, 'ok');
    assert.ok(
      !JSON.stringify(items).includes('Верни строго один JSON-объект'),
      'промпты не попадают в события',
    );
    assert.ok(
      !JSON.stringify(items).includes('я'.repeat(32)),
      'сырой текст/ответ модели не попадает в события (только path/коды/слоты)',
    );

    const exchanges = await sqlRows<{
      attempt: number;
      purpose: string | null;
      repair_round: number | null;
      raw_response: string;
    }>(
      `SELECT attempt, purpose, repair_round, raw_response
         FROM ai_exchanges
        WHERE job_id = $1 AND stage = 'script'
        ORDER BY attempt`,
      [scriptJob.id],
    );
    assert.equal(exchanges.length, 2);
    assert.equal(exchanges[0]!.purpose, 'generation');
    assert.equal(exchanges[0]!.repair_round, null);
    assert.equal(exchanges[1]!.purpose, 'repair');
    assert.equal(exchanges[1]!.repair_round, 1);
    assert.ok(JSON.stringify(JSON.parse(exchanges[1]!.raw_response)).includes('repairs'));
    // Обе попытки учтены в стоимости job (токены/стоимость > 0).
    const usage = scriptJob.usage;
    assert.ok(usage.prompt_tokens > 0 && usage.completion_tokens > 0 && usage.cost_usd > 0);

    // Selection → backend mapping: repair downstream не вызывается.
    const exchangesBefore = await sqlRows<{ count: number }>(
      `SELECT count(*)::int AS count FROM ai_exchanges WHERE job_id = $1`,
      [scriptJob.id],
    );
    const chosen = (scriptJob.script_variants as any[]).find((variant) => variant.ordinal === 1);
    const selected = await http(app, {
      method: 'POST',
      url: `/v1/jobs/${scriptJob.id}/select-script`,
      token: authorToken,
      headers: { 'idempotency-key': `f18-select-${randomUUID()}` },
      payload: { variant_id: chosen.id },
    });
    assert.equal(selected.status, 202, JSON.stringify(selected.body));
    const done = await waitForJob(app, authorToken, scriptJob.id, ['succeeded', 'failed']);
    assert.equal(done.status, 'succeeded', JSON.stringify(done.error ?? null));
    const exchangesAfter = await sqlRows<{ count: number }>(
      `SELECT count(*)::int AS count FROM ai_exchanges WHERE job_id = $1`,
      [scriptJob.id],
    );
    assert.equal(exchangesAfter[0]!.count, exchangesBefore[0]!.count, 'mapping не вызывает repair/AI заново');
  },
);

test(
  'F-18/A: repair_partial — первый repair исправил часть, второй нацелен на оставшийся слот; 2 раунда',
  { skip },
  async (t) => {
    await resetDatabase();
    const runtime = await createRuntime({
      ...FAST,
      AI_MAX_ATTEMPTS: '3',
      FAKE_LLM_MODE: 'repair_partial',
    });
    t.after(() => runtime.close());
    const app = runtime.app;
    const authorToken = await login(app, TEST_AUTHOR);
    const ownerToken = await login(app, TEST_OWNER);
    const scriptJob = await startScriptJob(app, authorToken, SEED_TEMPLATE_IDS.quote_card);
    assert.equal(scriptJob.status, 'awaiting_script', JSON.stringify(scriptJob.error ?? null));
    const variants = scriptJob.script_variants as any[];
    const v1 = variants.find((variant) => variant.ordinal === 1);
    const v2 = variants.find((variant) => variant.ordinal === 2);
    assert.ok(v1 && v2);
    assert.ok(v1.repair);
    assert.equal(v1.repair.rounds, 2);
    assert.deepEqual(
      v1.repair.slots.map((slot: any) => slot.slot_id).sort(),
      ['hook_text', 'quote_text'],
    );
    assert.equal(v2.repair, null, 'валидный вариант без repair-пометки');
    const events = await http(app, { method: 'GET', url: `/v1/jobs/${scriptJob.id}/events`, token: ownerToken });
    const applied = (events.body.items as any[]).filter((event) => event.event === 'script.repair.applied');
    assert.equal(applied.length, 2);
    assert.deepEqual(applied.map((event) => event.payload.round), [1, 2]);
    assert.deepEqual(applied[1].payload.slot_ids, ['hook_text'], 'второй раунд — только остаток');
    const exchanges = await sqlRows<{ attempt: number; purpose: string | null; repair_round: number | null }>(
      `SELECT attempt, purpose, repair_round FROM ai_exchanges
        WHERE job_id = $1 AND stage = 'script' ORDER BY attempt`,
      [scriptJob.id],
    );
    assert.deepEqual(
      exchanges.map((row) => `${row.purpose}:${row.repair_round}`),
      ['generation:null', 'repair:1', 'repair:2'],
    );
  },
);

test(
  'F-18/A: repair_stuck — после 2 repair лимит исчерпан: failed AI_INVALID_OUTPUT+TEXT_OVERFLOW, без вариантов/draft/ready',
  { skip },
  async (t) => {
    await resetDatabase();
    const runtime = await createRuntime({
      ...FAST,
      AI_MAX_ATTEMPTS: '3',
      FAKE_LLM_MODE: 'repair_stuck',
    });
    t.after(() => runtime.close());
    const app = runtime.app;
    const authorToken = await login(app, TEST_AUTHOR);
    const ownerToken = await login(app, TEST_OWNER);
    const scriptJob = await startScriptJob(app, authorToken, SEED_TEMPLATE_IDS.quote_card);
    assert.equal(scriptJob.status, 'failed');
    assert.equal(scriptJob.error?.code, 'AI_INVALID_OUTPUT');
    assert.equal(scriptJob.error?.details?.stage, 'script');
    assert.equal(scriptJob.error?.details?.attempt, 3);
    const issues = scriptJob.error?.details?.issues as Array<{ path: string; message: string }>;
    assert.ok(Array.isArray(issues) && issues.length > 0);
    assert.ok(issues.some((issue) => issue.message.includes('TEXT_OVERFLOW')));
    for (const issue of issues) {
      assert.deepEqual(Object.keys(issue).sort(), ['message', 'path'], 'job error issues безопасны');
    }
    assert.equal(scriptJob.script_variants, undefined, 'частичные варианты не сохранены');
    assert.equal(scriptJob.script, undefined);
    assert.equal(scriptJob.storyboard, undefined);
    const variants = await sqlRows<{ count: number }>(
      'SELECT count(*)::int AS count FROM job_script_variants WHERE job_id = $1',
      [scriptJob.id],
    );
    assert.equal(variants[0]!.count, 0);
    const drafts = await sqlRows<{ count: number }>('SELECT count(*)::int AS count FROM drafts WHERE job_id = $1', [
      scriptJob.id,
    ]);
    assert.equal(drafts[0]!.count, 0, 'draft не создан');
    const ready = await sqlRows<{ count: number }>(
      `SELECT count(*)::int AS count FROM draft_versions WHERE status IN ('ready','approved')`,
    );
    assert.equal(ready[0]!.count, 0);
    const events = await http(app, { method: 'GET', url: `/v1/jobs/${scriptJob.id}/events`, token: ownerToken });
    const items = events.body.items as any[];
    assert.equal(items.filter((event) => event.event === 'script.repair.applied').length, 2);
    assert.equal(items.filter((event) => event.event === 'script.generated').length, 0);
    const exchanges = await sqlRows<{ purpose: string | null; repair_round: number | null }>(
      `SELECT purpose, repair_round FROM ai_exchanges
        WHERE job_id = $1 AND stage = 'script' ORDER BY attempt`,
      [scriptJob.id],
    );
    assert.deepEqual(
      exchanges.map((row) => `${row.purpose}:${row.repair_round}`),
      ['generation:null', 'repair:1', 'repair:2'],
    );
  },
);

test(
  'F-18/A: при AI_MAX_ATTEMPTS=1 repair не запускается; после initial overflow — failed без repair-вызова',
  { skip },
  async (t) => {
    await resetDatabase();
    const runtime = await createRuntime({
      ...FAST,
      AI_MAX_ATTEMPTS: '1',
      FAKE_LLM_MODE: 'repair_once',
    });
    t.after(() => runtime.close());
    const app = runtime.app;
    const authorToken = await login(app, TEST_AUTHOR);
    const scriptJob = await startScriptJob(app, authorToken, SEED_TEMPLATE_IDS.quote_card);
    assert.equal(scriptJob.status, 'failed');
    assert.equal(scriptJob.error?.code, 'AI_INVALID_OUTPUT');
    assert.equal(scriptJob.error?.details?.stage, 'script');
    assert.equal(scriptJob.error?.details?.attempt, 1);
    const exchanges = await sqlRows<{ purpose: string | null; repair_round: number | null }>(
      `SELECT purpose, repair_round FROM ai_exchanges
        WHERE job_id = $1 AND stage = 'script' ORDER BY attempt`,
      [scriptJob.id],
    );
    assert.deepEqual(exchanges.map((row) => `${row.purpose}:${row.repair_round}`), ['generation:null']);
    assert.equal(scriptJob.script_variants, undefined);
  },
);

test(
  'F-18/A: ревизия промптом лечится тем же repair, создаёт одну версию, не увеличивает revision_count за repair; ключ/история сохранены',
  { skip },
  async (t) => {
    await resetDatabase();
    const runtime = await createRuntime({
      ...FAST,
      AI_MAX_ATTEMPTS: '2',
      FAKE_LLM_MODE: 'repair_once',
    });
    t.after(() => runtime.close());
    const app = runtime.app;
    const authorToken = await login(app, TEST_AUTHOR);
    const scriptJob = await startScriptJob(app, authorToken, SEED_TEMPLATE_IDS.quote_card);
    assert.equal(scriptJob.status, 'awaiting_script', JSON.stringify(scriptJob.error ?? null));
    const target = (scriptJob.script_variants as any[]).find((variant) => variant.ordinal === 1);
    const other = (scriptJob.script_variants as any[]).find((variant) => variant.ordinal === 2);
    assert.ok(target && other);

    const reviseKey = `f18-rev-${randomUUID()}`;
    const reviseUrl = `/v1/jobs/${scriptJob.id}/script-variants/${target.id}/revise`;
    const revised = await http(app, {
      method: 'POST',
      url: reviseUrl,
      token: authorToken,
      headers: { 'idempotency-key': reviseKey },
      payload: { prompt: 'Сделай хук мягче' },
    });
    assert.equal(revised.status, 201, JSON.stringify(revised.body));
    assert.equal(revised.body.version, 2);
    assert.equal(revised.body.ordinal, 1);
    assert.equal(revised.body.revision_count, 1, 'repair не увеличивает revision_count');
    const revisionId = revised.body.variant_id as string;

    const after = await http(app, { method: 'GET', url: `/v1/jobs/${scriptJob.id}`, token: authorToken });
    const variants = after.body.script_variants as any[];
    assert.equal(variants.length, 3, 'repair не создаёт новых вариантов сверх одной ревизии');
    const newVariant = variants.find((variant) => variant.id === revisionId);
    assert.ok(newVariant);
    assert.ok(newVariant.repair, 'revision-вариант имеет repair-пометку');
    assert.equal(newVariant.repair.rounds, 1);
    assert.ok(newVariant.repair.slots.some((slot: any) => slot.slot_id === 'hook_text'));
    assert.equal(variants.find((variant) => variant.id === target.id).status, 'superseded');
    assert.equal(variants.find((variant) => variant.id === other.id).status, 'active');

    const replay = await http(app, {
      method: 'POST',
      url: reviseUrl,
      token: authorToken,
      headers: { 'idempotency-key': reviseKey },
      payload: { prompt: 'Сделай хук мягче' },
    });
    assert.equal(replay.status, 201, JSON.stringify(replay.body));
    assert.equal(replay.body.variant_id, revisionId);
    assert.equal(replay.body.version, 2);
    assert.equal(replay.body.revision_count, 1);

    const exchanges = await sqlRows<{ purpose: string | null; repair_round: number | null }>(
      `SELECT purpose, repair_round FROM ai_exchanges
        WHERE job_id = $1 AND stage = 'script' ORDER BY attempt`,
      [scriptJob.id],
    );
    assert.ok(exchanges.some((row) => row.purpose === 'revision'));
    assert.ok(exchanges.some((row) => row.purpose === 'repair' && row.repair_round === 1));
  },
);

test(
  'F-18 residual: max-тексты (caption 80/42, hook 60/72, main/quote 120, CTA 60) проходят script для всех активных шаблонов v4; оба варианта, repair не нужен',
  { skip },
  async (t) => {
    await resetDatabase();
    const runtime = await createRuntime({ ...FAST, FAKE_LLM_MODE: 'max_texts' });
    t.after(() => runtime.close());
    const app = runtime.app;
    const authorToken = await login(app, TEST_AUTHOR);
    const templateIds = [
      SEED_TEMPLATE_IDS.quote_card,
      SEED_TEMPLATE_IDS.quote_micro,
      SEED_TEMPLATE_IDS.photo_slideshow,
      SEED_TEMPLATE_IDS.meme_caption,
      SEED_TEMPLATE_IDS.author_intro_memes,
    ];
    for (const templateId of templateIds) {
      const template = await http(app, { method: 'GET', url: `/v1/templates/${templateId}`, token: authorToken });
      assert.equal(template.status, 200, JSON.stringify(template.body));
      assert.equal(template.body.design_code_version, 'design-code.v4');
      const budgets = new Map<string, number>(
        (template.body.slots as Array<{ id: string; maxChars: number }>).map((slot) => [slot.id, slot.maxChars]),
      );
      const scriptJob = await startScriptJob(app, authorToken, templateId);
      assert.equal(
        scriptJob.status,
        'awaiting_script',
        `${templateId}: ${JSON.stringify(scriptJob.error ?? null)}`,
      );
      assert.equal(scriptJob.script_variants.length, 2, `${templateId}: оба варианта сохранены`);
      for (const variant of scriptJob.script_variants as any[]) {
        assert.equal(variant.repair, null, `${templateId}: repair не потребовался (max-тексты v4 помещаются)`);
        assert.ok(variant.content.slots.length >= 1);
        for (const slot of variant.content.slots as Array<{ slot_id: string; content: string }>) {
          const budget = budgets.get(slot.slot_id);
          assert.ok(budget !== undefined, `${templateId}: слот ${slot.slot_id}`);
          assert.equal(slot.content.length, budget, `${templateId}: max-текст ровно на maxChars (${slot.slot_id})`);
        }
      }
      const photoSlots = (scriptJob.script_variants as any[]).map((variant) =>
        new Map(
          (variant.content.slots as Array<{ slot_id: string; content: string }>).map((slot) => [
            slot.slot_id,
            slot.content,
          ]),
        ),
      );
      if (templateId === SEED_TEMPLATE_IDS.photo_slideshow) {
        for (const slots of photoSlots) {
          assert.equal(slots.get('hook_text')?.length, 60);
          assert.equal(slots.get('main_text')?.length, 120);
          assert.equal(slots.get('caption_text')?.length, 80);
          assert.equal(slots.get('cta')?.length, 60);
        }
      }
      if (templateId === SEED_TEMPLATE_IDS.quote_micro) {
        for (const slots of photoSlots) {
          assert.equal(slots.get('hook_text')?.length, 60);
          assert.equal(slots.get('quote_text')?.length, 120);
          assert.equal(slots.get('cta')?.length, 60);
        }
      }
    }
  },
);

test(
  'F-18 residual: repair_once на photo_slideshow v3 (design-code.v4) — оба варианта repaired, patch только проблемных слотов, один раунд',
  { skip },
  async (t) => {
    await resetDatabase();
    const runtime = await createRuntime({
      ...FAST,
      AI_MAX_ATTEMPTS: '2',
      FAKE_LLM_MODE: 'repair_once',
    });
    t.after(() => runtime.close());
    const app = runtime.app;
    const authorToken = await login(app, TEST_AUTHOR);
    const ownerToken = await login(app, TEST_OWNER);
    const scriptJob = await startScriptJob(app, authorToken, SEED_TEMPLATE_IDS.photo_slideshow);
    assert.equal(scriptJob.status, 'awaiting_script', JSON.stringify(scriptJob.error ?? null));
    const variants = scriptJob.script_variants as any[];
    assert.equal(variants.length, 2, 'число вариантов не меняется');
    const v1 = variants.find((variant) => variant.ordinal === 1);
    const v2 = variants.find((variant) => variant.ordinal === 2);
    assert.ok(v1 && v2);
    // repair_once: вариант 1 — hook_text, вариант 2 — main_text; оба варианта сохранены.
    assert.ok(v1.repair && v2.repair);
    assert.equal(v1.repair.rounds, 1);
    assert.equal(v2.repair.rounds, 1);
    assert.deepEqual(
      v1.repair.slots.map((slot: any) => slot.slot_id),
      ['hook_text'],
    );
    assert.deepEqual(
      v2.repair.slots.map((slot: any) => slot.slot_id),
      ['main_text'],
    );
    const events = await http(app, { method: 'GET', url: `/v1/jobs/${scriptJob.id}/events`, token: ownerToken });
    const applied = (events.body.items as any[]).filter((event) => event.event === 'script.repair.applied');
    assert.equal(applied.length, 1);
    assert.equal(applied[0].payload.round, 1);
    assert.deepEqual(applied[0].payload.variant_ordinals, [1, 2]);
    assert.deepEqual(applied[0].payload.slot_ids, ['hook_text', 'main_text']);
    const exchanges = await sqlRows<{ purpose: string | null; repair_round: number | null }>(
      `SELECT purpose, repair_round FROM ai_exchanges
        WHERE job_id = $1 AND stage = 'script' ORDER BY attempt`,
      [scriptJob.id],
    );
    assert.deepEqual(
      exchanges.map((row) => `${row.purpose}:${row.repair_round}`),
      ['generation:null', 'repair:1'],
    );
    for (const variant of variants) {
      for (const slot of variant.content.slots as Array<{ slot_id: string; content: string }>) {
        assert.ok(slot.content.length > 0);
      }
    }
  },
);
