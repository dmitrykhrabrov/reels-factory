import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { findForbiddenCtaWordForms } from '@reels/contracts';
import {
  createJob,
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

type StoryboardMode = 'retry-recover' | 'always-cta' | 'always-overflow';

/**
 * D-13/D-14/D-15 (S35-20/21/22): профиль/промпт после штатного seed, storyboard
 * 4 типов строится из замороженного шаблона, модель отдаёт только слоты,
 * CTA-бан и переполнение ловятся на storyboard с retry; исчерпание — failed.
 */
test(
  'D-13/D-14/D-15: активный профиль/промпт, storyboard из шаблона, CTA-бан и переполнение с retry',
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
    assert.equal(legacyJob.body.error.code, 'TEMPLATE_INCOMPATIBLE');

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
    let mode: StoryboardMode = 'retry-recover';
    let storyboardAttempts = 0;
    const storyboardRequests: LlmRequest[] = [];

    llm.complete = async (request) => {
      const result = await originalComplete(request);
      if (request.stage !== 'storyboard') return result;
      storyboardAttempts += 1;
      storyboardRequests.push(request);
      const payload = JSON.parse(result.content) as { slots: Array<{ slot_id: string; content: string }> };
      if (mode === 'retry-recover') {
        if (storyboardAttempts === 1) {
          const cta = payload.slots.find((slot) => slot.slot_id === 'cta');
          if (cta) cta.content = 'Сохраните видео';
        } else if (storyboardAttempts === 2) {
          const hook = payload.slots.find((slot) => slot.slot_id === 'hook_text');
          // 30 символов <= maxChars v5 (30), но фактическая раскладка не помещается.
          if (hook) hook.content = 'ш'.repeat(30);
        }
      } else if (mode === 'always-cta') {
        const cta = payload.slots.find((slot) => slot.slot_id === 'cta');
        if (cta) cta.content = 'Сохраните видео';
      } else {
        const hook = payload.slots.find((slot) => slot.slot_id === 'hook_text');
        if (hook) hook.content = 'ш'.repeat(30);
      }
      return { ...result, content: JSON.stringify(payload) };
    };

    const firstJobResponse = await createJob(app, authorToken, templateId, randomUUID());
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
    const done = await waitForJob(app, authorToken, firstJobId, ['succeeded']);

    assert.ok(
      done.prompt_versions.some((prompt: any) => prompt.kind === 'profile' && prompt.version === 3),
      'F-07 A: новый job фиксирует активный профильный промпт v3',
    );
    assert.equal(storyboardAttempts, 3, 'storyboard: CTA-бан и переполнение — retry, затем успех');
    assert.ok(storyboardRequests.every((request) => request.schemaName === 'storyboard.v2'));
    assert.ok(
      storyboardRequests[0]!.messages[0]!.content.includes('maxChars 30'),
      'F-05/B2: в промпт передан реалистичный maxChars v5 (30), а не worst-case лимит',
    );
    assert.ok(
      !storyboardRequests[0]!.messages[0]!.content.includes('эффективный лимит'),
      'F-05/B2: эффективный лимит min(maxChars, pixelCap) из промпта убран',
    );
    assert.ok(
      storyboardRequests[0]!.messages[1]!.content.includes('storyboard.v2'),
      'промпт storyboard объявляет контракт storyboard.v2',
    );
    assert.ok(
      storyboardRequests[0]!.messages[0]!.content.includes('Не используй призывы сохранять или делиться роликом'),
      'CTA-запрет передаётся в профильный слой промпта без старых фиксированных фраз',
    );
    assert.ok(
      storyboardRequests[0]!.messages[1]!.content.includes('запрещены призывы сохранять или делиться роликом'),
      'CTA-запрет передаётся в output-контракт storyboard',
    );
    assert.ok(
      storyboardRequests[0]!.messages[1]!.content.includes('Тема и контекст'),
      'F-06: правило темы/контекста/вводного хука передаётся в промпт storyboard',
    );
    assert.ok(
      storyboardRequests[0]!.messages[1]!.content.includes('вводный хук'),
      'F-06: вводный хук явно требуется в промпте storyboard',
    );
    assert.ok(
      !storyboardRequests[0]!.messages[0]!.content.includes(SEED_PROFILE.disclaimer) &&
        !storyboardRequests[0]!.messages[1]!.content.includes(SEED_PROFILE.disclaimer),
      'F-07 A: дисклеймер не передаётся в промпт генерируемых текстов',
    );
    assert.ok(
      storyboardRequests[0]!.messages[0]!.content.includes('Не добавляй в слоты и тексты ролика медицинский дисклеймер'),
      'F-07 A: правило не добавлять дисклеймер в слоты передано',
    );

    // Backend собрал раскадровку из шаблона, а не из сценария/ответа модели.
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

    const storyboardExchanges = await sqlRows<{ attempt: number; raw_response: string }>(
      `SELECT attempt, raw_response
         FROM ai_exchanges
        WHERE job_id = $1 AND stage = 'storyboard'
        ORDER BY attempt`,
      [firstJobId],
    );
    assert.equal(storyboardExchanges.length, 3);
    for (const row of storyboardExchanges) {
      const response = JSON.parse(row.raw_response) as Record<string, unknown>;
      assert.deepEqual(Object.keys(response), ['slots'], 'модель на storyboard вернула только текстовые слоты');
    }

    const retryEvents = await sqlRows<{ stage: string; attempt: number }>(
      `SELECT stage, attempt
         FROM job_events
        WHERE job_id = $1 AND event = 'retry.scheduled' AND stage = 'storyboard'
        ORDER BY attempt`,
      [firstJobId],
    );
    assert.deepEqual(
      retryEvents.map((event) => event.attempt),
      [1, 2],
      'storyboard-ошибки дают retry с обратной связью',
    );

    // ---------- CTA-бан: исчерпание retry -> failed, без draft/раскадровки ----------
    mode = 'always-cta';
    storyboardAttempts = 0;
    const failedCtaJobResponse = await createJob(app, authorToken, templateId, randomUUID());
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
    const failedCta = await waitForJob(app, authorToken, failedCtaJobId, ['failed']);
    assert.equal(failedCta.error?.code, 'AI_INVALID_OUTPUT');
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

    // ---------- D-13: переполнение на storyboard, исчерпание retry -> failed ----------
    mode = 'always-overflow';
    storyboardAttempts = 0;
    const overflowJobResponse = await createJob(app, authorToken, templateId, randomUUID());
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
    const failedOverflow = await waitForJob(app, authorToken, overflowJobId, ['failed']);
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
