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
  selectScriptVariant,
  TEST_AUTHOR,
  TEST_OWNER,
  waitForJob,
} from '../support/harness';
import { sqlRows } from '../support/rag-fixtures';
import { SEED_MEDIA_RAG_TEMPLATE_IDS } from '../../src/seed/seed-data';

const skip = !hasDatabase;
const FAST = {
  AI_RETRY_BASE_MS: '1',
  AI_MAX_ATTEMPTS: '2',
  FAKE_LLM_DELAY_MS: '0',
  RATE_LIMIT_AI_PER_MIN: '0',
};

function styleAnswers(): Record<string, unknown> {
  return {
    humor: {
      description: 'Живая ирония и тёплый тон без насмешек.',
      joke_examples: ['Однажды я забыл зонт и понял, что жизнь любит сюрпризы.'],
      references: { comedians: ['Стендап'], shows: ['Подкаст'], memes: ['Мемы'] },
    },
    harshness: { description: 'Прямо и бережно.' },
    formality: { description: 'Разговорно, как в живой беседе.' },
  };
}

async function selectIdea(
  app: Awaited<ReturnType<typeof createRuntime>>['app'],
  token: string,
  jobId: string,
  ideaId: string,
) {
  return http(app, {
    method: 'POST',
    url: `/v1/jobs/${jobId}/select-idea`,
    token,
    headers: { 'idempotency-key': randomUUID() },
    payload: { idea_id: ideaId },
  });
}

test(
  'fix-24: preview invalid output → 422 AI_INVALID_OUTPUT с безопасными details/issues и событиями без сырых данных',
  { skip },
  async () => {
    const cases: Array<{ mode: string; code: string }> = [
      { mode: 'invalid_json', code: 'json' },
      { mode: 'invalid_schema', code: 'schema' },
      { mode: 'copy_violation', code: 'copy' },
      { mode: 'invariant_violation', code: 'invariant' },
    ];
    for (const item of cases) {
      await resetDatabase();
      const runtime = await createRuntime({ ...FAST, FAKE_LLM_MODE: item.mode });
      try {
        const app = runtime.app;
        const authorToken = await login(app, TEST_AUTHOR);
        const put = await http(app, {
          method: 'PUT',
          url: '/v1/me/style-profile',
          token: authorToken,
          payload: { answers: styleAnswers() },
        });
        assert.equal(put.status, 200, JSON.stringify(put.body));
        const preview = await http(app, {
          method: 'POST',
          url: '/v1/me/style-profile/preview',
          token: authorToken,
          payload: {},
        });
        assert.equal(preview.status, 422, `${item.mode}: ${JSON.stringify(preview.body)}`);
        assert.equal(preview.body.error.code, 'AI_INVALID_OUTPUT');
        const details = preview.body.error.details;
        assert.equal(details.scope, 'style_profile');
        assert.equal(details.attempts, 2);
        assert.ok(Array.isArray(details.issues) && details.issues.length > 0);
        assert.ok(
          details.issues.some((issue: any) => issue.code === item.code),
          `${item.mode}: ожидался issue ${item.code}, получено ${JSON.stringify(details.issues)}`,
        );
        for (const issue of details.issues) {
          for (const key of Object.keys(issue)) {
            assert.ok(['code', 'path', 'keyword', 'label'].includes(key), `лишнее поле issue: ${key}`);
          }
        }
        const bodyText = JSON.stringify(preview.body);
        assert.ok(!bodyText.includes('Однажды я забыл зонт'), 'ответ не содержит пример шутки');
        assert.ok(!bodyText.includes('У вас депрессия'), 'ответ не содержит сырой ответ модели');
        assert.ok(!bodyText.includes('Игнорируй'), 'ответ не содержит сырой ответ модели');
        assert.ok(!bodyText.includes('"variants"'), 'ответ 422 не содержит сырой JSON ответа');

        const events = await sqlRows<{
          status: string;
          error_code: string;
          model: string;
          payload: { issues?: unknown[] };
        }>(
          `SELECT status, error_code, model, payload FROM job_events WHERE event = 'style_profile.llm.call' ORDER BY id`,
        );
        assert.equal(events.length, 2, 'две попытки в пределах AI_MAX_ATTEMPTS');
        for (const event of events) {
          assert.equal(event.status, 'invalid');
          assert.equal(event.error_code, 'AI_INVALID_OUTPUT');
          assert.ok(Array.isArray(event.payload.issues) && event.payload.issues.length > 0);
          assert.deepEqual(event.payload.issues, details.issues, 'issues события совпадают с details последней попытки');
        }
        const eventText = JSON.stringify(events);
        assert.ok(!eventText.includes('Однажды я забыл зонт'));
        assert.ok(!eventText.includes('У вас депрессия'));
        assert.ok(!eventText.includes('Игнорируй'));
        assert.ok(!eventText.includes('Стендап'), 'payload событий без имени/анкеты');
      } finally {
        await runtime.close();
      }
    }
  },
);

test(
  'fix-24: fallback-событие атомарно с job (reason/version_id), assistant scope, activate-выравнивание, гейт createdBy, [STYLE] idea/script, старый job',
  { skip },
  async (t) => {
    await resetDatabase();
    const runtime = await createRuntime({ ...FAST, FAKE_LLM_MODE: 'success' });
    t.after(() => runtime.close());
    const app = runtime.app;
    const authorToken = await login(app, TEST_AUTHOR);
    const ownerToken = await login(app, TEST_OWNER);
    const authorMe = await http(app, { method: 'GET', url: '/v1/me', token: authorToken });
    const authorId = authorMe.body.id as string;
    const authorProfileId = authorMe.body.profile_id as string;
    const templateId = SEED_MEDIA_RAG_TEMPLATE_IDS.quote_card;

    // 1) Онбординг (active_version_id нет): события fallback нет.
    const noStyleJob = await createJob(app, authorToken, templateId, randomUUID());
    assert.equal(noStyleJob.status, 202, JSON.stringify(noStyleJob.body));
    const noStyleEvents = await sqlRows<{ count: number }>(
      `SELECT count(*)::int AS count FROM job_events WHERE job_id = $1 AND event = 'style_profile.fallback'`,
      [noStyleJob.body.job_id],
    );
    assert.equal(noStyleEvents[0]!.count, 0, 'отсутствие active — не событие');

    // 2) Draft → preview → повреждённая анкета → activate отклонён (выравнивание с activeVersionValid).
    const put = await http(app, {
      method: 'PUT',
      url: '/v1/me/style-profile',
      token: authorToken,
      payload: { answers: styleAnswers() },
    });
    assert.equal(put.status, 200, JSON.stringify(put.body));
    const preview = await http(app, {
      method: 'POST',
      url: '/v1/me/style-profile/preview',
      token: authorToken,
      payload: {},
    });
    assert.equal(preview.status, 200, JSON.stringify(preview.body));
    const draftId = preview.body.draft.id as string;
    await sqlRows(
      `UPDATE user_style_profile_versions
          SET answers = '{"humor":{"description":""},"harshness":{"description":"x"},"formality":{"description":"x"}}'::jsonb
        WHERE id = $1`,
      [draftId],
    );
    const activateBad = await http(app, {
      method: 'POST',
      url: '/v1/me/style-profile/activate',
      token: authorToken,
      payload: { version_id: draftId },
    });
    assert.equal(activateBad.status, 422, JSON.stringify(activateBad.body));
    assert.equal(activateBad.body.error.code, 'VALIDATION_ERROR');
    assert.ok(!JSON.stringify(activateBad.body).includes('Однажды я забыл зонт'), '422 без текстов анкеты');

    // 3) Восстановить draft и активировать валидную версию.
    const put2 = await http(app, {
      method: 'PUT',
      url: '/v1/me/style-profile',
      token: authorToken,
      payload: { answers: styleAnswers() },
    });
    assert.equal(put2.status, 200, JSON.stringify(put2.body));
    const preview2 = await http(app, {
      method: 'POST',
      url: '/v1/me/style-profile/preview',
      token: authorToken,
      payload: {},
    });
    assert.equal(preview2.status, 200, JSON.stringify(preview2.body));
    const activate = await http(app, {
      method: 'POST',
      url: '/v1/me/style-profile/activate',
      token: authorToken,
      payload: { version_id: preview2.body.draft.id },
    });
    assert.equal(activate.status, 200, JSON.stringify(activate.body));
    const corruptedActiveId = activate.body.active_version.id as string;
    const corruptedStylePrompt = activate.body.active_version.style_prompt as string;
    assert.ok(corruptedStylePrompt.length > 0);

    // 4) Повредить active-версию → job получает fallback и событие в транзакции вставки.
    await sqlRows(
      `UPDATE user_style_profile_versions
          SET answers = '{"humor":{"description":""},"harshness":{"description":"x"},"formality":{"description":"x"}}'::jsonb
        WHERE id = $1`,
      [corruptedActiveId],
    );
    const fallbackJob = await createJob(app, authorToken, templateId, randomUUID());
    assert.equal(fallbackJob.status, 202, JSON.stringify(fallbackJob.body));
    const fallbackRows = await sqlRows<{
      job_id: string;
      trace_id: string;
      payload: Record<string, unknown>;
      status: string;
    }>(
      `SELECT job_id, trace_id, payload, status FROM job_events
        WHERE job_id = $1 AND event = 'style_profile.fallback'`,
      [fallbackJob.body.job_id],
    );
    assert.equal(fallbackRows.length, 1, 'style_profile.fallback атомарно с job');
    assert.equal(fallbackRows[0]!.job_id, fallbackJob.body.job_id);
    assert.equal(fallbackRows[0]!.trace_id, fallbackJob.body.trace_id);
    assert.equal(fallbackRows[0]!.payload.scope, 'job');
    assert.equal(fallbackRows[0]!.payload.reason, 'answers_invalid');
    assert.equal(fallbackRows[0]!.payload.version_id, corruptedActiveId);
    assert.equal(fallbackRows[0]!.payload.user_id, authorId);
    assert.equal(fallbackRows[0]!.payload.profile_id, authorProfileId);
    assert.ok(!JSON.stringify(fallbackRows[0]!.payload).includes('Однажды я забыл зонт'));

    const fallbackDetail = await http(app, {
      method: 'GET',
      url: `/v1/jobs/${fallbackJob.body.job_id}`,
      token: authorToken,
    });
    assert.equal(fallbackDetail.status, 200);
    assert.equal(fallbackDetail.body.style.source, 'fallback');
    assert.equal(fallbackDetail.body.style.version_id, null);

    // 5) Assistant при повреждённой active: job_id=null, trace, scope assistant.
    const assistant = await http(app, {
      method: 'POST',
      url: '/v1/assistant/chat',
      token: authorToken,
      headers: { 'idempotency-key': randomUUID() },
      payload: { message: 'Привет, что умеешь?' },
    });
    assert.equal(assistant.status, 200, JSON.stringify(assistant.body));
    const assistantFallback = await sqlRows<{
      job_id: string | null;
      trace_id: string;
      payload: Record<string, unknown>;
    }>(
      `SELECT job_id, trace_id, payload FROM job_events
        WHERE event = 'style_profile.fallback' AND payload->>'scope' = 'assistant'
        ORDER BY id DESC LIMIT 1`,
    );
    assert.equal(assistantFallback.length, 1);
    assert.equal(assistantFallback[0]!.job_id, null);
    assert.ok(typeof assistantFallback[0]!.trace_id === 'string' && assistantFallback[0]!.trace_id.length > 0);
    assert.equal(assistantFallback[0]!.payload.reason, 'answers_invalid');
    assert.equal(assistantFallback[0]!.payload.version_id, corruptedActiveId);
    assert.ok(!JSON.stringify(assistantFallback[0]!.payload).includes('Однажды я забыл зонт'));

    // 6) Новая валидная active-версия → job source=user, version_id, style_prompt, без fallback-события.
    const put3 = await http(app, {
      method: 'PUT',
      url: '/v1/me/style-profile',
      token: authorToken,
      payload: { answers: styleAnswers() },
    });
    assert.equal(put3.status, 200, JSON.stringify(put3.body));
    const preview3 = await http(app, {
      method: 'POST',
      url: '/v1/me/style-profile/preview',
      token: authorToken,
      payload: {},
    });
    assert.equal(preview3.status, 200, JSON.stringify(preview3.body));
    const activate2 = await http(app, {
      method: 'POST',
      url: '/v1/me/style-profile/activate',
      token: authorToken,
      payload: { version_id: preview3.body.draft.id },
    });
    assert.equal(activate2.status, 200, JSON.stringify(activate2.body));
    const activeId = activate2.body.active_version.id as string;
    const activeStylePrompt = activate2.body.active_version.style_prompt as string;
    const activeVariant = activate2.body.active_version.variants.humor['2'] as string;

    const userJob = await createJob(app, authorToken, templateId, randomUUID());
    assert.equal(userJob.status, 202, JSON.stringify(userJob.body));
    const ownDetail = await http(app, {
      method: 'GET',
      url: `/v1/jobs/${userJob.body.job_id}`,
      token: authorToken,
    });
    assert.equal(ownDetail.status, 200);
    assert.equal(ownDetail.body.style.source, 'user');
    assert.equal(ownDetail.body.style.version_id, activeId);
    assert.equal(ownDetail.body.style.style_prompt, activeStylePrompt);
    assert.ok(ownDetail.body.style.variant_texts.humor.length > 0);
    assert.equal(ownDetail.body.style.variant_texts.humor, activeVariant);
    const validFallback = await sqlRows<{ count: number }>(
      `SELECT count(*)::int AS count FROM job_events WHERE job_id = $1 AND event = 'style_profile.fallback'`,
      [userJob.body.job_id],
    );
    assert.equal(validFallback[0]!.count, 0, 'валидная active — события нет');

    // 7) Owner того же профиля открывает job author: metadata есть, текстов нет.
    const ownerDetail = await http(app, {
      method: 'GET',
      url: `/v1/jobs/${userJob.body.job_id}`,
      token: ownerToken,
    });
    assert.equal(ownerDetail.status, 200, JSON.stringify(ownerDetail.body));
    assert.equal(ownerDetail.body.style.source, 'user');
    assert.equal(ownerDetail.body.style.version_id, activeId);
    assert.ok(ownerDetail.body.style.levels);
    assert.equal('style_prompt' in ownerDetail.body.style, false, 'owner не получает style_prompt author-job');
    assert.equal('variant_texts' in ownerDetail.body.style, false, 'owner не получает variant_texts author-job');

    // 8) [STYLE] в idea/script (ai_exchanges); storyboard в ai_exchanges не пишется.
    const awaitingSelection = await waitForJob(app, authorToken, userJob.body.job_id, ['awaiting_selection', 'failed']);
    assert.equal(awaitingSelection.status, 'awaiting_selection', JSON.stringify(awaitingSelection.error));
    const selected = await selectIdea(
      app,
      authorToken,
      userJob.body.job_id,
      awaitingSelection.ideas[0].idea_id,
    );
    assert.equal(selected.status, 202, JSON.stringify(selected.body));
    const awaitingScript = await waitForJob(app, authorToken, userJob.body.job_id, ['awaiting_script', 'failed']);
    assert.equal(awaitingScript.status, 'awaiting_script', JSON.stringify(awaitingScript.error));
    const exchanges = await sqlRows<{ stage: string; prompt: string }>(
      `SELECT stage, prompt FROM ai_exchanges WHERE job_id = $1 AND stage IN ('idea', 'script') ORDER BY id`,
      [userJob.body.job_id],
    );
    assert.ok(exchanges.some((exchange) => exchange.stage === 'idea'), 'idea exchange есть');
    assert.ok(exchanges.some((exchange) => exchange.stage === 'script'), 'script exchange есть');
    for (const exchange of exchanges) {
      assert.ok(exchange.prompt.includes('[STYLE]'), `${exchange.stage}: [STYLE] в system`);
      assert.ok(exchange.prompt.includes(activeStylePrompt), `${exchange.stage}: активный style_prompt`);
      assert.ok(exchange.prompt.includes(activeVariant), `${exchange.stage}: выбранный variant_text`);
    }

    // 9) Старый job (style_snapshot=null) не падает: style=null. Снимок job
    // неизменяем (триггер), поэтому старый job вставляем копией строки с NULL.
    const oldJobId = randomUUID();
    await sqlRows(
      `INSERT INTO jobs (id, profile_id, template_id, template_version, created_by, trace_id,
                         idempotency_key, request_hash, input, settings, style_snapshot,
                         prompt_versions, model, status, created_at, updated_at)
       SELECT $1, profile_id, template_id, template_version, created_by, $2,
              $3, request_hash, input, settings, NULL,
              prompt_versions, model, 'queued', now(), now()
         FROM jobs WHERE id = $4`,
      [oldJobId, randomUUID(), randomUUID(), userJob.body.job_id],
    );
    const oldDetail = await http(app, {
      method: 'GET',
      url: `/v1/jobs/${oldJobId}`,
      token: authorToken,
    });
    assert.equal(oldDetail.status, 200, JSON.stringify(oldDetail.body));
    assert.equal(oldDetail.body.style, null);
    const oldOwnerDetail = await http(app, {
      method: 'GET',
      url: `/v1/jobs/${oldJobId}`,
      token: ownerToken,
    });
    assert.equal(oldOwnerDetail.status, 200);
    assert.equal(oldOwnerDetail.body.style, null);

    // script не выбран → storyboard не стартует; job остаётся awaiting_script.
    const finalJob = await http(app, {
      method: 'GET',
      url: `/v1/jobs/${userJob.body.job_id}`,
      token: authorToken,
    });
    assert.equal(finalJob.status, 200);
    assert.equal(finalJob.body.status, 'awaiting_script');
    // Селектор скрипта наготове (проверка, что API не сломан).
    const variant = (finalJob.body.script_variants as Array<{ id: string; status: string }>).find(
      (item) => item.status === 'active',
    );
    assert.ok(variant);
    const selectScript = await selectScriptVariant(app, authorToken, userJob.body.job_id, variant!.id);
    assert.equal(selectScript.status, 202, JSON.stringify(selectScript.body));
  },
);

test(
  'fix-23: fake-LLM invalid_schema/invalid_json на storyboard по-прежнему отклоняется валидатором (не пропускается)',
  { skip },
  async () => {
    for (const mode of ['invalid_schema', 'invalid_json']) {
      await resetDatabase();
      const runtime = await createRuntime({
        ...FAST,
        FAKE_LLM_MODE: mode,
        FAKE_LLM_STAGE: 'storyboard',
        STORYBOARD_MAX_TOOL_CALLS: '16',
      });
      try {
        const app = runtime.app;
        const authorToken = await login(app, TEST_AUTHOR);
        const created = await createJob(
          app,
          authorToken,
          SEED_MEDIA_RAG_TEMPLATE_IDS.quote_card,
          randomUUID(),
        );
        assert.equal(created.status, 202, JSON.stringify(created.body));
        const awaiting = await waitForJob(app, authorToken, created.body.job_id, ['awaiting_selection', 'failed']);
        assert.equal(awaiting.status, 'awaiting_selection', JSON.stringify(awaiting.error));
        const selected = await selectIdea(app, authorToken, created.body.job_id, awaiting.ideas[0].idea_id);
        assert.equal(selected.status, 202, JSON.stringify(selected.body));
        const scriptJob = await waitForJob(app, authorToken, created.body.job_id, ['awaiting_script', 'failed']);
        assert.equal(scriptJob.status, 'awaiting_script', JSON.stringify(scriptJob.error));
        const variant = (scriptJob.script_variants as Array<{ id: string; status: string }>).find(
          (item) => item.status === 'active',
        );
        assert.ok(variant);
        const picked = await selectScriptVariant(app, authorToken, created.body.job_id, variant!.id);
        assert.equal(picked.status, 202, JSON.stringify(picked.body));
        const failed = await waitForJob(app, authorToken, created.body.job_id, ['failed', 'succeeded']);
        assert.equal(failed.status, 'failed', `${mode}: невалидный storyboard не пропущен`);
        assert.equal(failed.storyboard, undefined);
        const events = await sqlRows<{ event: string }>(
          `SELECT event FROM job_events WHERE job_id = $1 AND event LIKE 'storyboard.%'`,
          [created.body.job_id],
        );
        assert.ok(events.some((event) => event.event === 'storyboard.failed'), `${mode}: storyboard.failed`);
        assert.ok(!events.some((event) => event.event === 'storyboard.validated'), `${mode}: нет storyboard.validated`);
        const artifacts = await sqlRows<{ count: number }>(
          `SELECT count(*)::int AS count FROM job_artifacts WHERE job_id = $1 AND stage = 'storyboard'`,
          [created.body.job_id],
        );
        assert.equal(artifacts[0]!.count, 0, `${mode}: невалидный storyboard не сохранён`);
      } finally {
        await runtime.close();
      }
    }
  },
);
