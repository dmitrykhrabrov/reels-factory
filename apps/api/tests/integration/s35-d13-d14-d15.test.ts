import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { findForbiddenCtaWordForms } from '@reels/contracts';
import {
  completeScriptFlow,
  createJob,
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
import { activeTemplateInput } from '../support/media-fixtures';
import { quoteCardPayload, quoteCardScenes } from '../support/s35-fixtures';
import { LLM_CLIENT, type LlmClient, type LlmRequest } from '../../src/ai/llm.port';
import { SEED_PROFILE, SEED_PROFILE_ID } from '../../src/seed/seed-data';

const skip = !hasDatabase;

type ScriptMode = 'retry-recover' | 'always-cta' | 'always-overflow';

/**
 * D-13/D-14/D-15 (S35-20/21/22) + F-08: профиль/промпт после штатного seed,
 * script.v2 отдаёт 2 slot-ready-варианта, storyboard 4 типов строится backend
 * из замороженного шаблона без LLM-storyboard; CTA-бан и переполнение слотов
 * ловятся на стадии script с retry; исчерпание — failed, затем выбор варианта.
 */
test(
  'D-13/D-14/D-15 + F-08: активный профиль/промпт, slot-ready script, storyboard из шаблона, CTA-бан и переполнение с retry',
  { skip },
  async (t) => {
    await resetDatabase();
    const runtime = await createRuntime({
      AI_MAX_ATTEMPTS: '3',
      AI_RETRY_BASE_MS: '1',
      FAKE_LLM_DELAY_MS: '0',
    });
    t.after(() => runtime.close());
    const app = runtime.app;
    const ownerToken = await login(app, TEST_OWNER);
    const authorToken = await login(app, TEST_AUTHOR);

    // ---------- D-14/F-07 A: штатный seed обновляет активный production-профиль/промпт ----------
    const profileRows = await sqlRows<{ cta: string; disclaimer: string }>(
      'SELECT cta, disclaimer FROM profiles WHERE id = $1',
      [SEED_PROFILE_ID],
    );
    assert.equal(profileRows[0]?.cta, '', 'профиль без фиксированной CTA-фразы');
    assert.equal(
      profileRows[0]?.disclaimer,
      SEED_PROFILE.disclaimer,
      'F-07 A: профиль/API сохраняют дисклеймер',
    );
    const promptRows = await sqlRows<{ version: number; content: string }>(
      `SELECT pv.version, pv.content
         FROM prompt_versions pv
         JOIN prompts p ON p.id = pv.prompt_id
        WHERE p.kind = 'profile' AND p.profile_id = $1
        ORDER BY pv.version DESC`,
      [SEED_PROFILE_ID],
    );
    assert.ok(promptRows.length > 0, 'профильный промпт есть');
    assert.equal(promptRows[0]!.version, 3, 'F-07 A: активна новая версия профильного промпта v3');
    assert.ok(
      promptRows.every((row) => findForbiddenCtaWordForms(row.content).length === 0),
      'в профильных промптах нет запрещённых словоформ CTA',
    );
    const activeProfilePrompt = promptRows[0]!;
    const profilePromptV2 = promptRows.find((row) => row.version === 2);
    assert.ok(profilePromptV2, 'v2 остаётся историей');
    assert.ok(activeProfilePrompt.content.includes('Не добавляй в слоты и тексты ролика медицинский дисклеймер'));
    assert.ok(!activeProfilePrompt.content.includes(SEED_PROFILE.disclaimer), 'v3 без строки дисклеймера');
    assert.ok(profilePromptV2.content.includes(SEED_PROFILE.disclaimer), 'v2 не отредактирована');
    const profileApi = await http(app, { method: 'GET', url: '/v1/profile', token: ownerToken });
    assert.equal(profileApi.status, 200, JSON.stringify(profileApi.body));
    assert.equal(profileApi.body.disclaimer, SEED_PROFILE.disclaimer, 'API профиля возвращает дисклеймер');
    assert.ok(
      profileApi.body.active_prompts.some((prompt: any) => prompt.kind === 'profile' && prompt.version === 3),
      'API профиля показывает активную v3',
    );

    // ---------- MVP: активный legacy-шаблон вне 4 типов не создаёт новые job ----------
    const legacyTemplate = await http(app, {
      method: 'POST',
      url: '/v1/templates',
      token: ownerToken,
      payload: { ...activeTemplateInput({ title: 'Legacy-шаблон вне 4 типов' }), status: 'active' },
    });
    assert.equal(legacyTemplate.status, 201, JSON.stringify(legacyTemplate.body));
    const legacyJob = await createJob(app, authorToken, legacyTemplate.body.id, randomUUID());
    assert.equal(legacyJob.status, 422, JSON.stringify(legacyJob.body));
    // fix-21: активный шаблон без storyboard_mode=llm_tools отклоняется до проверки типа.
    assert.equal(legacyJob.body.error.code, 'TEMPLATE_STORYBOARD_MODE_UNSUPPORTED');

    // ---------- D-15: 4-типовый шаблон с таймингами, отличными от fake-сценария ----------
    const sceneDurations = [2, 3, 4, 5];
    const scenes = quoteCardScenes().map((scene, index) => ({
      ...scene,
      duration_sec: sceneDurations[index]!,
    }));
    const created = await http(app, {
      method: 'POST',
      url: '/v1/templates',
      token: ownerToken,
      payload: quoteCardPayload({
        status: 'active',
        durationSec: sceneDurations.reduce((sum, value) => sum + value, 0),
        composition: { timing_source: 'template', scenes },
      }),
    });
    assert.equal(created.status, 201, JSON.stringify(created.body));
    const templateId = created.body.id as string;

    const llm = runtime.workerApp.get<LlmClient>(LLM_CLIENT);
    const originalComplete = llm.complete.bind(llm);
    let mode: ScriptMode = 'retry-recover';
    let scriptAttempts = 0;
    const scriptRequests: LlmRequest[] = [];

    llm.complete = async (request) => {
      const result = await originalComplete(request);
      if (request.stage !== 'script') return result;
      scriptAttempts += 1;
      scriptRequests.push(request);
      if (request.schemaName === 'script.repair.v1') {
        // F-18/A: repair возвращает patch только проблемных слотов.
        const payload = JSON.parse(result.content) as {
          repairs: Array<{ variant_ordinal: number; slot_id: string; content: string }>;
        };
        const setRepair = (slotId: string, content: string): void => {
          const repair = payload.repairs.find((candidate) => candidate.slot_id === slotId);
          if (repair) repair.content = content;
        };
        if (mode === 'retry-recover') {
          if (scriptAttempts === 2) {
            // Первый repair исправил CTA, но hook всё ещё переполнен — второй раунд
            // нацелен на оставшийся слот.
            setRepair('hook_text', 'ш'.repeat(30));
          }
        } else if (mode === 'always-cta') {
          setRepair('cta', 'Сохраните видео');
        } else {
          setRepair('hook_text', 'ш'.repeat(30));
        }
        return { ...result, content: JSON.stringify(payload) };
      }
      const payload = JSON.parse(result.content) as {
        variants: Array<{ slots: Array<{ slot_id: string; content: string }> }>;
      };
      const slots = payload.variants[0]?.slots ?? [];
      const setSlot = (slotId: string, content: string): void => {
        const slot = slots.find((candidate) => candidate.slot_id === slotId);
        if (slot) slot.content = content;
      };
      if (mode === 'retry-recover') {
        if (scriptAttempts === 1) {
          setSlot('cta', 'Сохраните видео');
          // F-18/A: первичный ответ содержит и переполнение hook — repair получит
          // два проблемных слота; первый раунд исправит часть, второй — остаток.
          setSlot('hook_text', 'ш'.repeat(30));
        }
      } else if (mode === 'always-cta') {
        setSlot('cta', 'Сохраните видео');
      } else {
        setSlot('hook_text', 'ш'.repeat(30));
      }
      return { ...result, content: JSON.stringify(payload) };
    };

    const firstJobResponse = await createLegacyJob(app, authorToken, templateId, randomUUID());
    assert.equal(firstJobResponse.status, 202, JSON.stringify(firstJobResponse.body));
    const firstJobId = firstJobResponse.body.job_id as string;
    const awaiting = await waitForJob(app, authorToken, firstJobId, ['awaiting_selection']);
    const select = await http(app, {
      method: 'POST',
      url: `/v1/jobs/${firstJobId}/select-idea`,
      token: authorToken,
      headers: { 'idempotency-key': randomUUID() },
      payload: { idea_id: awaiting.ideas[0].idea_id },
    });
    assert.equal(select.status, 202, JSON.stringify(select.body));
    const awaitingScript = await waitForJob(app, authorToken, firstJobId, ['awaiting_script', 'failed']);
    assert.equal(awaitingScript.status, 'awaiting_script');
    assert.equal(awaitingScript.script_variants.length, 2, 'F-08: два slot-ready-варианта');
    assert.equal(awaitingScript.storyboard, undefined, 'F-08: storyboard не стартует до выбора сценария');
    const done = await completeScriptFlow(app, authorToken, firstJobId);
    assert.equal(done.status, 'succeeded');

    assert.ok(
      done.prompt_versions.some((prompt: any) => prompt.kind === 'profile' && prompt.version === 3),
      'F-07 A: новый job фиксирует активный профильный промпт v3',
    );
    assert.equal(scriptAttempts, 3, 'script: 1 initial + 2 repair (CTA-бан и переполнение), затем успех');
    assert.equal(scriptRequests[0]!.schemaName, 'script.v2');
    assert.ok(
      scriptRequests.slice(1).every((request) => request.schemaName === 'script.repair.v1'),
      'F-18/A: последующие вызовы — адресный repair по проблемным слотам',
    );
    assert.ok(
      scriptRequests[0]!.messages[0]!.content.includes('maxChars 30'),
      'F-05/B2: в промпт передан реалистичный maxChars v5 (30), а не worst-case лимит',
    );
    assert.ok(
      !scriptRequests[0]!.messages[0]!.content.includes('эффективный лимит'),
      'F-05/B2: эффективный лимит min(maxChars, pixelCap) из промпта убран',
    );
    assert.ok(
      scriptRequests[0]!.messages[1]!.content.includes('script.v2'),
      'промпт script объявляет контракт script.v2 (2 slot-ready-варианта)',
    );
    assert.ok(
      scriptRequests[0]!.messages[1]!.content.includes('Верни ровно 2 варианта сценария'),
      'F-08: script.v2 требует два варианта',
    );
    assert.ok(
      scriptRequests[0]!.messages[0]!.content.includes('Не используй призывы сохранять или делиться роликом'),
      'CTA-запрет передаётся в профильный слой промпта без старых фиксированных фраз',
    );
    assert.ok(
      scriptRequests[0]!.messages[1]!.content.includes('запрещены призывы сохранять или делиться роликом'),
      'CTA-запрет передаётся в output-контракт script',
    );
    assert.ok(
      scriptRequests[0]!.messages[1]!.content.includes('Тема и контекст'),
      'F-06: правило темы/контекста/вводного хука передаётся в промпт script',
    );
    assert.ok(
      scriptRequests[0]!.messages[1]!.content.includes('вводный хук'),
      'F-06: вводный хук явно требуется в промпте script',
    );
    assert.ok(
      !scriptRequests[0]!.messages[0]!.content.includes(SEED_PROFILE.disclaimer) &&
        !scriptRequests[0]!.messages[1]!.content.includes(SEED_PROFILE.disclaimer),
      'F-07 A: дисклеймер не передаётся в промпт генерируемых текстов',
    );
    assert.ok(
      scriptRequests[0]!.messages[0]!.content.includes('Не добавляй в слоты и тексты ролика медицинский дисклеймер'),
      'F-07 A: правило не добавлять дисклеймер в слоты передано',
    );

    // Backend маппит выбранный вариант в storyboard из замороженного шаблона;
    // отдельного LLM-вызова storyboard нет.
    assert.equal(done.storyboard.template_id, templateId);
    assert.equal(done.storyboard.template_version, 'v1');
    assert.deepEqual(
      done.storyboard.scenes.map((scene: any) => scene.duration_sec),
      sceneDurations,
      'тайминги сцен — из замороженного шаблона',
    );
    assert.deepEqual(
      done.storyboard.scenes.map((scene: any) => scene.start_sec),
      [0, 2, 5, 9],
    );
    assert.ok(
      done.storyboard.scenes.every((scene: any) => scene.visual_kind === 'text'),
      'legacy visual_kind не приходит от модели',
    );
    assert.ok(
      done.storyboard.scenes.every(
        (scene: any) =>
          scene.visual_note.includes('фон: цвет') &&
          scene.visual_note.includes('медиа нет') &&
          !scene.visual_note.includes('сток') &&
          !scene.visual_note.includes('видео автора'),
      ),
      'фон/медиа — из шаблона, без legacy-меток',
    );

    const scriptExchanges = await sqlRows<{
      attempt: number;
      raw_response: string;
      purpose: string | null;
      repair_round: number | null;
    }>(
      `SELECT attempt, raw_response, purpose, repair_round
         FROM ai_exchanges
        WHERE job_id = $1 AND stage = 'script'
        ORDER BY attempt`,
      [firstJobId],
    );
    assert.equal(scriptExchanges.length, 3);
    assert.equal(scriptExchanges[0]!.purpose, 'generation');
    assert.equal(scriptExchanges[0]!.repair_round, null);
    assert.equal(JSON.stringify(Object.keys(JSON.parse(scriptExchanges[0]!.raw_response))), JSON.stringify(['variants']));
    for (const row of scriptExchanges.slice(1)) {
      const response = JSON.parse(row.raw_response) as Record<string, unknown>;
      assert.deepEqual(Object.keys(response), ['repairs'], 'F-18/A: repair вернул только patch');
      assert.equal(row.purpose, 'repair');
      assert.ok(row.repair_round === 1 || row.repair_round === 2, 'repair_round учтён в ai_exchanges');
    }
    const llmStoryboardExchanges = await sqlRows<{ count: number }>(
      `SELECT count(*)::int AS count
         FROM ai_exchanges
        WHERE job_id = $1 AND stage = 'storyboard'`,
      [firstJobId],
    );
    assert.equal(llmStoryboardExchanges[0]!.count, 0, 'F-08: отдельный LLM-storyboard не вызывается');

    const retryEvents = await sqlRows<{ stage: string; attempt: number }>(
      `SELECT stage, attempt
         FROM job_events
        WHERE job_id = $1 AND event = 'retry.scheduled' AND stage = 'script'
        ORDER BY attempt`,
      [firstJobId],
    );
    assert.deepEqual(
      retryEvents.map((event) => event.attempt),
      [1, 2],
      'slot-ошибки script дают retry с обратной связью',
    );

    // ---------- CTA-бан: исчерпание retry -> failed, без вариантов/draft/раскадровки ----------
    mode = 'always-cta';
    scriptAttempts = 0;
    const failedCtaJobResponse = await createLegacyJob(app, authorToken, templateId, randomUUID());
    assert.equal(failedCtaJobResponse.status, 202, JSON.stringify(failedCtaJobResponse.body));
    const failedCtaJobId = failedCtaJobResponse.body.job_id as string;
    const awaitingCta = await waitForJob(app, authorToken, failedCtaJobId, ['awaiting_selection']);
    const selectCta = await http(app, {
      method: 'POST',
      url: `/v1/jobs/${failedCtaJobId}/select-idea`,
      token: authorToken,
      headers: { 'idempotency-key': randomUUID() },
      payload: { idea_id: awaitingCta.ideas[0].idea_id },
    });
    assert.equal(selectCta.status, 202, JSON.stringify(selectCta.body));
    const failedCta = await waitForJob(app, authorToken, failedCtaJobId, ['failed', 'awaiting_script']);
    assert.equal(failedCta.status, 'failed');
    assert.equal(failedCta.error?.code, 'AI_INVALID_OUTPUT');
    assert.equal(failedCta.script_variants, undefined);
    const draftsForFailedCta = await sqlRows<{ count: number }>(
      'SELECT count(*)::int AS count FROM drafts WHERE job_id = $1',
      [failedCtaJobId],
    );
    assert.equal(draftsForFailedCta[0]!.count, 0, 'после CTA-бана draft не создан');
    const storyboardForFailedCta = await sqlRows<{ count: number }>(
      `SELECT count(*)::int AS count
         FROM job_artifacts
        WHERE job_id = $1 AND stage = 'storyboard'`,
      [failedCtaJobId],
    );
    assert.equal(storyboardForFailedCta[0]!.count, 0, 'обрезанная/подменённая раскадровка не сохранена');

    // ---------- D-13: переполнение на script, исчерпание retry -> failed ----------
    mode = 'always-overflow';
    scriptAttempts = 0;
    const overflowJobResponse = await createLegacyJob(app, authorToken, templateId, randomUUID());
    assert.equal(overflowJobResponse.status, 202, JSON.stringify(overflowJobResponse.body));
    const overflowJobId = overflowJobResponse.body.job_id as string;
    const awaitingOverflow = await waitForJob(app, authorToken, overflowJobId, ['awaiting_selection']);
    const selectOverflow = await http(app, {
      method: 'POST',
      url: `/v1/jobs/${overflowJobId}/select-idea`,
      token: authorToken,
      headers: { 'idempotency-key': randomUUID() },
      payload: { idea_id: awaitingOverflow.ideas[0].idea_id },
    });
    assert.equal(selectOverflow.status, 202, JSON.stringify(selectOverflow.body));
    const failedOverflow = await waitForJob(app, authorToken, overflowJobId, ['failed', 'awaiting_script']);
    assert.equal(failedOverflow.status, 'failed');
    assert.equal(failedOverflow.error?.code, 'AI_INVALID_OUTPUT');
    const overflowDrafts = await sqlRows<{ count: number }>(
      'SELECT count(*)::int AS count FROM drafts WHERE job_id = $1',
      [overflowJobId],
    );
    assert.equal(overflowDrafts[0]!.count, 0, 'переполнение не превращается в обрезанный draft');
    const overflowStoryboard = await sqlRows<{ count: number }>(
      `SELECT count(*)::int AS count
         FROM job_artifacts
        WHERE job_id = $1 AND stage = 'storyboard'`,
      [overflowJobId],
    );
    assert.equal(overflowStoryboard[0]!.count, 0);
  },
);
