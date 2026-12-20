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
  waitForJob,
} from '../support/harness';
import { SEED_TEMPLATE_IDS } from '../../src/seed/seed-data';

const skip = !hasDatabase;

/**
 * F-09/F-12 + F-18 residual: активный seed-шаблон quote_card v8
 * (design-code.v4) проходит script-first без LLM-storyboard: backend mapping
 * строит storyboard.v2 из замороженного шаблона, а RenderManifest v2 фиксирует
 * design-code.v4, 4 сцены и две зоны source/caption в одной сцене B.
 */
test(
  'F-18 residual: quote_card v8 (design-code.v4) — F-08 script-first, storyboard из шаблона, RenderManifest v2 с B-зонами',
  { skip },
  async (t) => {
    await resetDatabase();
    const runtime = await createRuntime({ FAKE_LLM_DELAY_MS: '0' });
    t.after(() => runtime.close());
    const app = runtime.app;
    const authorToken = await login(app, TEST_AUTHOR);

    const jobResponse = await createLegacyJob(app, authorToken, SEED_TEMPLATE_IDS.quote_card, randomUUID());
    assert.equal(jobResponse.status, 202, JSON.stringify(jobResponse.body));
    const jobId = jobResponse.body.job_id as string;
    const awaiting = await waitForJob(app, authorToken, jobId, ['awaiting_selection']);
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
    assert.equal(awaitingScript.script_variants.length, 2, 'F-08: два slot-ready варианта под слоты v8');
    const done = await completeScriptFlow(app, authorToken, jobId);
    assert.equal(done.status, 'succeeded', JSON.stringify(done.error ?? null));
    assert.equal(done.storyboard.template_id, SEED_TEMPLATE_IDS.quote_card);
    assert.equal(done.storyboard.template_version, 'v8');
    assert.deepEqual(
      done.storyboard.scenes.map((scene: any) => scene.duration_sec),
      [5, 5, 5, 5],
      'v8 — 4 сцены по 5 секунд',
    );
    const slotScene = new Map(
      done.storyboard.slots.map((slot: any) => [slot.slot_id as string, slot.scene_ordinal as number]),
    );
    assert.equal(slotScene.get('hook_text'), 1, 'hook — сцена 1');
    assert.equal(slotScene.get('quote_text'), 2, 'quote — сцена 2');
    assert.equal(slotScene.get('source_note'), 3, 'source — сцена 3');
    assert.equal(slotScene.get('caption_text'), 3, 'caption — та же сцена 3 (B)');
    assert.equal(slotScene.get('cta'), 4, 'CTA — сцена 4');

    // Манифест v2 собирается из замороженной версии v8, без медиа и без LLM.
    const renderResponse = await http(app, {
      method: 'POST',
      url: `/v1/jobs/${jobId}/render`,
      token: authorToken,
      headers: { 'idempotency-key': randomUUID() },
      payload: {},
    });
    assert.equal(renderResponse.status, 202, JSON.stringify(renderResponse.body));
    const draftId = renderResponse.body.draft_id as string;
    const draft = await http(app, { method: 'GET', url: `/v1/drafts/${draftId}`, token: authorToken });
    assert.equal(draft.status, 200, JSON.stringify(draft.body));
    const manifest = draft.body.versions[0].manifest as Record<string, any>;
    assert.equal(manifest.schema_version, 'render-manifest.v2');
    assert.equal(manifest.composition_type, 'quote_card');
    assert.equal(manifest.design_code_version, 'design-code.v4');
    assert.equal(manifest.template.version, 'v8');
    assert.deepEqual(manifest.safe_zones, { top_px: 250, bottom_px: 350, side_px: 60 });
    assert.equal(manifest.scenes.length, 4);
    assert.deepEqual(
      manifest.scenes.map((scene: any) => scene.text.map((text: any) => text.role)),
      [['hook'], ['quote'], ['source', 'caption'], ['cta']],
      'сцена 3 — source и caption двумя зонами одной сцены B',
    );
    const quote = manifest.scenes[1].text[0];
    assert.equal(quote.max_lines, 6, 'v2 quote — до 6 строк');
    assert.ok(quote.layout.font_size_px >= 48 && quote.layout.font_size_px <= 88);
    for (const text of manifest.scenes[2].text) {
      assert.ok(text.layout.font_size_px >= 42, `${text.role} не ниже 42 px`);
      assert.equal(text.max_lines, 6, `${text.role} — до 6 строк`);
    }
    const cta = manifest.scenes[3].text[0];
    assert.equal(cta.max_lines, 3, 'v2 CTA — до 3 строк');
    assert.ok(cta.layout.font_size_px >= 42 && cta.layout.font_size_px <= 72);
  },
);
