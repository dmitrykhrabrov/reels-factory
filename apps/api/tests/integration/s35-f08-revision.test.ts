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
import { SEED_TEMPLATE_IDS } from '../../src/seed/seed-data';

const skip = !hasDatabase;

/**
 * F-08 (fix-03b): ревизия slot-ready-сценария промптом создаёт новую версию,
 * не перезаписывает выбранную/старую; лимит 3 ревизии/job; выбор сценария
 * запускает backend mapping в слоты без отдельного LLM-storyboard.
 */
test(
  'F-08: ревизия сценария промптом — новая версия, parent/аудит, лимит 3, идемпотентность; выбор → backend mapping без LLM-storyboard',
  { skip },
  async (t) => {
    await resetDatabase();
    const runtime = await createRuntime();
    t.after(() => runtime.close());
    const app = runtime.app;
    const authorToken = await login(app, TEST_AUTHOR);
    const ownerToken = await login(app, TEST_OWNER);
    const templateId = SEED_TEMPLATE_IDS.quote_card;

    const created = await createLegacyJob(app, authorToken, templateId, `f08-${randomUUID()}`);
    assert.equal(created.status, 202, JSON.stringify(created.body));
    const jobId = created.body.job_id as string;

    const awaiting = await waitForJob(app, authorToken, jobId, ['awaiting_selection', 'failed']);
    assert.equal(awaiting.status, 'awaiting_selection');
    const selectIdea = await http(app, {
      method: 'POST',
      url: `/v1/jobs/${jobId}/select-idea`,
      token: authorToken,
      headers: { 'idempotency-key': `f08-idea-${randomUUID()}` },
      payload: { idea_id: awaiting.ideas[0].idea_id },
    });
    assert.equal(selectIdea.status, 202, JSON.stringify(selectIdea.body));

    const scriptJob = await waitForJob(app, authorToken, jobId, ['awaiting_script', 'failed']);
    assert.equal(scriptJob.status, 'awaiting_script');
    assert.equal(scriptJob.storyboard, undefined, 'storyboard не стартует до выбора сценария');
    assert.equal(scriptJob.selected_script_variant_id, null);
    const activeAtStart = (scriptJob.script_variants ?? []).filter((variant: any) => variant.status === 'active');
    assert.equal(activeAtStart.length, 2, 'первичная генерация даёт 2 slot-ready-варианта');
    assert.deepEqual(
      activeAtStart.map((variant: any) => variant.ordinal).sort(),
      [1, 2],
    );
    const firstOrdinal = activeAtStart.find((variant: any) => variant.ordinal === 1);
    const secondOrdinal = activeAtStart.find((variant: any) => variant.ordinal === 2);
    assert.ok(firstOrdinal && secondOrdinal);

    // Ревизия варианта 1: новая версия, parent_id, старая — superseded.
    const revisePrompt = 'Сделай хук мягче и короче';
    const reviseKey = `f08-rev-${randomUUID()}`;
    const reviseUrl = `/v1/jobs/${jobId}/script-variants/${firstOrdinal.id}/revise`;
    const revised = await http(app, {
      method: 'POST',
      url: reviseUrl,
      token: authorToken,
      headers: { 'idempotency-key': reviseKey },
      payload: { prompt: revisePrompt },
    });
    assert.equal(revised.status, 201, JSON.stringify(revised.body));
    assert.equal(revised.body.ordinal, 1);
    assert.equal(revised.body.version, 2);
    assert.equal(revised.body.revision_count, 1);
    assert.equal(revised.body.status, 'awaiting_script');
    assert.notEqual(revised.body.variant_id, firstOrdinal.id);
    const revisionV2Id = revised.body.variant_id as string;

    // Идемпотентный реплей: та же версия, без новой строки/ревизии.
    const replay = await http(app, {
      method: 'POST',
      url: reviseUrl,
      token: authorToken,
      headers: { 'idempotency-key': reviseKey },
      payload: { prompt: revisePrompt },
    });
    assert.equal(replay.status, 201, JSON.stringify(replay.body));
    assert.equal(replay.body.variant_id, revisionV2Id);
    assert.equal(replay.body.version, 2);
    assert.equal(replay.body.revision_count, 1);
    // Тот же ключ с другим промптом — конфликт идемпотентности.
    const keyConflict = await http(app, {
      method: 'POST',
      url: reviseUrl,
      token: authorToken,
      headers: { 'idempotency-key': reviseKey },
      payload: { prompt: 'Другой промпт' },
    });
    assert.equal(keyConflict.status, 409, JSON.stringify(keyConflict.body));
    assert.equal(keyConflict.body.error.code, 'IDEMPOTENCY_CONFLICT');

    const afterRevise = await http(app, { method: 'GET', url: `/v1/jobs/${jobId}`, token: authorToken });
    assert.equal(afterRevise.status, 200, JSON.stringify(afterRevise.body));
    const variantsAfter = afterRevise.body.script_variants as any[];
    const oldV1 = variantsAfter.find((variant) => variant.id === firstOrdinal.id);
    const newV2 = variantsAfter.find((variant) => variant.id === revisionV2Id);
    const untouched = variantsAfter.find((variant) => variant.id === secondOrdinal.id);
    assert.ok(oldV1 && newV2 && untouched);
    assert.equal(oldV1.status, 'superseded');
    assert.equal(newV2.status, 'active');
    assert.equal(newV2.source, 'revision');
    assert.equal(newV2.parent_id, firstOrdinal.id);
    assert.equal(newV2.ordinal, 1);
    assert.equal(newV2.version, 2);
    assert.equal(untouched.status, 'active', 'ревизия одного ordinal не трогает другой');
    assert.equal(untouched.version, 1);
    assert.equal(afterRevise.body.revision_count, 1);
    assert.equal(afterRevise.body.selected_script_variant_id, null);
    assert.equal(afterRevise.body.storyboard, undefined);

    // Ревизия варианта 2 и третья ревизия по ordinal 1.
    const reviseSecond = await http(app, {
      method: 'POST',
      url: `/v1/jobs/${jobId}/script-variants/${secondOrdinal.id}/revise`,
      token: authorToken,
      headers: { 'idempotency-key': `f08-rev-${randomUUID()}` },
      payload: { prompt: 'Сделай второй вариант теплее' },
    });
    assert.equal(reviseSecond.status, 201, JSON.stringify(reviseSecond.body));
    assert.equal(reviseSecond.body.ordinal, 2);
    assert.equal(reviseSecond.body.version, 2);
    assert.equal(reviseSecond.body.revision_count, 2);

    const reviseThird = await http(app, {
      method: 'POST',
      url: `/v1/jobs/${jobId}/script-variants/${revisionV2Id}/revise`,
      token: authorToken,
      headers: { 'idempotency-key': `f08-rev-${randomUUID()}` },
      payload: { prompt: 'Добавь ясности в цитату' },
    });
    assert.equal(reviseThird.status, 201, JSON.stringify(reviseThird.body));
    assert.equal(reviseThird.body.ordinal, 1);
    assert.equal(reviseThird.body.version, 3);
    assert.equal(reviseThird.body.revision_count, 3);
    const revisionV3Id = reviseThird.body.variant_id as string;

    // Лимит 3 ревизии/job: четвёртая — 409 до вызова модели.
    const overLimit = await http(app, {
      method: 'POST',
      url: `/v1/jobs/${jobId}/script-variants/${revisionV3Id}/revise`,
      token: authorToken,
      headers: { 'idempotency-key': `f08-rev-${randomUUID()}` },
      payload: { prompt: 'Ещё одна ревизия' },
    });
    assert.equal(overLimit.status, 409, JSON.stringify(overLimit.body));
    assert.equal(overLimit.body.error.code, 'JOB_STATE_CONFLICT');

    // Выбор варианта ordinal 2 (после ревизии) и backend mapping без LLM-storyboard.
    const beforeSelect = await http(app, { method: 'GET', url: `/v1/jobs/${jobId}`, token: authorToken });
    const chosen = (beforeSelect.body.script_variants as any[]).find(
      (variant) => variant.ordinal === 2 && variant.status === 'active',
    );
    assert.ok(chosen, 'активный вариант ordinal 2 есть');
    const selectScript = await http(app, {
      method: 'POST',
      url: `/v1/jobs/${jobId}/select-script`,
      token: authorToken,
      headers: { 'idempotency-key': `f08-select-${randomUUID()}` },
      payload: { variant_id: chosen.id },
    });
    assert.equal(selectScript.status, 202, JSON.stringify(selectScript.body));
    assert.equal(selectScript.body.status, 'processing');

    const finalJob = await waitForJob(app, authorToken, jobId, ['succeeded', 'failed']);
    assert.equal(finalJob.status, 'succeeded', JSON.stringify(finalJob.error));
    assert.equal(finalJob.selected_script_variant_id, chosen.id);
    assert.ok(finalJob.storyboard && Array.isArray(finalJob.storyboard.slots));
    for (const slot of finalJob.storyboard.slots) {
      const fromScript = chosen.content.slots.find((item: any) => item.slot_id === slot.slot_id);
      assert.ok(fromScript, `слот ${slot.slot_id} есть в выбранном варианте`);
      assert.equal(slot.content, fromScript.content);
    }

    // Повторная ревизия после выбора/завершения недопустима.
    const afterSelection = await http(app, {
      method: 'POST',
      url: `/v1/jobs/${jobId}/script-variants/${chosen.id}/revise`,
      token: authorToken,
      headers: { 'idempotency-key': `f08-rev-${randomUUID()}` },
      payload: { prompt: 'Поздняя ревизия' },
    });
    assert.equal(afterSelection.status, 409, JSON.stringify(afterSelection.body));
    assert.equal(afterSelection.body.error.code, 'JOB_STATE_CONFLICT');

    // Аудит: script.generated/script.selected/script.revised; LLM-storyboard не вызывался.
    const events = await http(app, { method: 'GET', url: `/v1/jobs/${jobId}/events`, token: ownerToken });
    assert.equal(events.status, 200, JSON.stringify(events.body));
    const names = events.body.items.map((event: any) => event.event);
    for (const required of ['script.generated', 'script.revised', 'script.selected']) {
      assert.ok(names.includes(required), `событие ${required} должно быть`);
    }
    assert.equal(names.filter((name: string) => name === 'script.generated').length, 1);
    const storyboardAi = events.body.items.filter(
      (event: any) => event.stage === 'storyboard' && (event.event === 'ai.request' || event.event === 'stage.started'),
    );
    assert.equal(storyboardAi.length, 0, 'отдельная LLM-стадия storyboard не вызывается');
  },
);

/**
 * fix-03b, краевой дефект (F-08): select-script не должен перезаписывать
 * Idempotency-Key/request_hash ревизии. Регрессия из отчёта тестировщика:
 * revise (201, key K) → select-script этого revision-варианта (202, key S) →
 * повтор revise с тем же K и prompt — replay 201 с тем же variant_id, а не
 * 409 JOB_STATE_CONFLICT. Реальный конфликт состояния/ключа остаётся 409.
 */
test(
  'F-08: replay revise после select-script его revision-варианта — 201; ключи выбора и ревизии раздельны',
  { skip },
  async (t) => {
    await resetDatabase();
    const runtime = await createRuntime();
    t.after(() => runtime.close());
    const app = runtime.app;
    const authorToken = await login(app, TEST_AUTHOR);
    const templateId = SEED_TEMPLATE_IDS.quote_card;

    const created = await createLegacyJob(app, authorToken, templateId, `f08-replay-${randomUUID()}`);
    assert.equal(created.status, 202, JSON.stringify(created.body));
    const jobId = created.body.job_id as string;

    const awaiting = await waitForJob(app, authorToken, jobId, ['awaiting_selection', 'failed']);
    assert.equal(awaiting.status, 'awaiting_selection');
    const selectIdea = await http(app, {
      method: 'POST',
      url: `/v1/jobs/${jobId}/select-idea`,
      token: authorToken,
      headers: { 'idempotency-key': `f08-idea-${randomUUID()}` },
      payload: { idea_id: awaiting.ideas[0].idea_id },
    });
    assert.equal(selectIdea.status, 202, JSON.stringify(selectIdea.body));

    const scriptJob = await waitForJob(app, authorToken, jobId, ['awaiting_script', 'failed']);
    assert.equal(scriptJob.status, 'awaiting_script');
    const target = (scriptJob.script_variants as any[]).find(
      (variant) => variant.ordinal === 1 && variant.status === 'active',
    );
    assert.ok(target, 'активный вариант ordinal 1 есть');

    // Revise с ключом K создаёт revision-вариант V2.
    const prompt = 'Сделай хук мягче и короче';
    const reviseKey = `f08-rev-${randomUUID()}`;
    const reviseUrl = `/v1/jobs/${jobId}/script-variants/${target.id}/revise`;
    const revised = await http(app, {
      method: 'POST',
      url: reviseUrl,
      token: authorToken,
      headers: { 'idempotency-key': reviseKey },
      payload: { prompt },
    });
    assert.equal(revised.status, 201, JSON.stringify(revised.body));
    const revisionV2Id = revised.body.variant_id as string;
    assert.equal(revised.body.version, 2);

    // Выбор именно этого revision-варианта другим ключом S.
    const selectKey = `f08-select-${randomUUID()}`;
    const selected = await http(app, {
      method: 'POST',
      url: `/v1/jobs/${jobId}/select-script`,
      token: authorToken,
      headers: { 'idempotency-key': selectKey },
      payload: { variant_id: revisionV2Id },
    });
    assert.equal(selected.status, 202, JSON.stringify(selected.body));
    assert.equal(selected.body.status, 'processing');

    // Повтор revise с исходным K и тем же prompt после выбора — replay 201,
    // а не 409: ключ ревизии не перезаписан выбором.
    const replayAfterSelect = await http(app, {
      method: 'POST',
      url: reviseUrl,
      token: authorToken,
      headers: { 'idempotency-key': reviseKey },
      payload: { prompt },
    });
    assert.equal(replayAfterSelect.status, 201, JSON.stringify(replayAfterSelect.body));
    assert.equal(replayAfterSelect.body.variant_id, revisionV2Id);
    assert.equal(replayAfterSelect.body.ordinal, 1);
    assert.equal(replayAfterSelect.body.version, 2);
    assert.equal(replayAfterSelect.body.revision_count, 1);

    // Тот же ключ ревизии с другим prompt — реальный IDEMPOTENCY_CONFLICT.
    const reviseKeyConflict = await http(app, {
      method: 'POST',
      url: reviseUrl,
      token: authorToken,
      headers: { 'idempotency-key': reviseKey },
      payload: { prompt: 'Другой промпт' },
    });
    assert.equal(reviseKeyConflict.status, 409, JSON.stringify(reviseKeyConflict.body));
    assert.equal(reviseKeyConflict.body.error.code, 'IDEMPOTENCY_CONFLICT');

    // Ключи операций не смешиваются: ключ ревизии нельзя использовать для
    // select-script, ключ выбора — для revise.
    const selectWithRevisionKey = await http(app, {
      method: 'POST',
      url: `/v1/jobs/${jobId}/select-script`,
      token: authorToken,
      headers: { 'idempotency-key': reviseKey },
      payload: { variant_id: revisionV2Id },
    });
    assert.equal(selectWithRevisionKey.status, 409, JSON.stringify(selectWithRevisionKey.body));
    assert.equal(selectWithRevisionKey.body.error.code, 'IDEMPOTENCY_CONFLICT');
    const reviseWithSelectKey = await http(app, {
      method: 'POST',
      url: reviseUrl,
      token: authorToken,
      headers: { 'idempotency-key': selectKey },
      payload: { prompt },
    });
    assert.equal(reviseWithSelectKey.status, 409, JSON.stringify(reviseWithSelectKey.body));
    assert.equal(reviseWithSelectKey.body.error.code, 'IDEMPOTENCY_CONFLICT');

    // Replay select-script с тем же ключом S — 202 без новой работы; другой
    // ключ выбора — 409 JOB_STATE_CONFLICT (вариант уже выбран).
    const selectReplay = await http(app, {
      method: 'POST',
      url: `/v1/jobs/${jobId}/select-script`,
      token: authorToken,
      headers: { 'idempotency-key': selectKey },
      payload: { variant_id: revisionV2Id },
    });
    assert.equal(selectReplay.status, 202, JSON.stringify(selectReplay.body));
    const selectConflict = await http(app, {
      method: 'POST',
      url: `/v1/jobs/${jobId}/select-script`,
      token: authorToken,
      headers: { 'idempotency-key': `f08-select-${randomUUID()}` },
      payload: { variant_id: revisionV2Id },
    });
    assert.equal(selectConflict.status, 409, JSON.stringify(selectConflict.body));
    assert.equal(selectConflict.body.error.code, 'JOB_STATE_CONFLICT');

    // Ревизия с новым ключом после выбора — реальный конфликт состояния.
    const lateRevise = await http(app, {
      method: 'POST',
      url: reviseUrl,
      token: authorToken,
      headers: { 'idempotency-key': `f08-rev-${randomUUID()}` },
      payload: { prompt: 'Поздняя ревизия' },
    });
    assert.equal(lateRevise.status, 409, JSON.stringify(lateRevise.body));
    assert.equal(lateRevise.body.error.code, 'JOB_STATE_CONFLICT');

    // Выбранный revision-вариант уходит в backend mapping; новых ревизий нет.
    const finalJob = await waitForJob(app, authorToken, jobId, ['succeeded', 'failed']);
    assert.equal(finalJob.status, 'succeeded', JSON.stringify(finalJob.error));
    assert.equal(finalJob.selected_script_variant_id, revisionV2Id);
    assert.equal(finalJob.revision_count, 1);
    const finalVariants = finalJob.script_variants as any[];
    assert.equal(finalVariants.length, 3, 'новая ревизия после выбора не создавалась');
    assert.equal(finalVariants.find((variant) => variant.id === revisionV2Id).status, 'selected');
    for (const slot of finalJob.storyboard.slots) {
      const fromScript = finalVariants
        .find((variant) => variant.id === revisionV2Id)
        .content.slots.find((item: any) => item.slot_id === slot.slot_id);
      assert.ok(fromScript, `слот ${slot.slot_id} есть в выбранном revision-варианте`);
      assert.equal(slot.content, fromScript.content);
    }

    // Replay исходного revise остаётся 201 и после завершения job.
    const replayAfterSucceeded = await http(app, {
      method: 'POST',
      url: reviseUrl,
      token: authorToken,
      headers: { 'idempotency-key': reviseKey },
      payload: { prompt },
    });
    assert.equal(replayAfterSucceeded.status, 201, JSON.stringify(replayAfterSucceeded.body));
    assert.equal(replayAfterSucceeded.body.variant_id, revisionV2Id);
    assert.equal(replayAfterSucceeded.body.status, 'succeeded');
  },
);
