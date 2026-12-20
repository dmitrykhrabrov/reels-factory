import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import {
  completeScriptFlow,
  createRuntime,
  hasDatabase,
  http,
  httpMultipart,
  login,
  resetDatabase,
  TEST_AUTHOR,
  TEST_OWNER,
  waitForJob,
} from '../support/harness';

const skip = !hasDatabase;

/** Минимальный PNG-заголовок разной ширины (разные checksum → разные ассеты). */
function pngBytes(width: number): Buffer {
  const buffer = Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Wl2n1cAAAAASUVORK5CYII=',
    'base64',
  );
  buffer.writeUInt32BE(width, 16);
  buffer.writeUInt32BE(8, 20);
  return buffer;
}

function photoForm(width: number): FormData {
  const form = new FormData();
  form.append('file', new Blob([new Uint8Array(pngBytes(width))], { type: 'image/png' }), `photo-${width}.png`);
  form.append('kind', 'photo');
  form.append('source', 'coco');
  form.append('title', 'Почему люди боятся просить о помощи');
  form.append('description', 'Офис, поддержка, просьба о помощи');
  form.append(
    'metadata',
    JSON.stringify({
      language: 'ru',
      texts: [{ field: 'caption', text: 'Почему люди боятся просить о помощи' }],
      rights_confirmed: true,
      rights_basis: 'Синтетическая тестовая фикстура',
      license: 'CC-BY-4.0',
      attribution: 'test fixture',
    }),
  );
  return form;
}

test('jobs-create: confirm создаёт job с идеями (не видео/скрипт), выбор идеи — отдельный человек-шаг', { skip }, async (t) => {
  await resetDatabase();
  const runtime = await createRuntime({
    FAKE_ASSISTANT_MODE: 'read_then_write',
    MEDIA_VECTOR_MIN_SCORE: '0',
    MEDIA_MUSIC_MIN_SCORE: '0',
  });
  t.after(() => runtime.close());
  const app = runtime.app;
  const token = await login(app, TEST_AUTHOR);
  const ownerToken = await login(app, TEST_OWNER);
  for (const width of [8, 9, 10]) {
    const uploaded = await httpMultipart(app, {
      url: '/v1/media-library/assets',
      token: ownerToken,
      form: photoForm(width),
      idempotencyKey: randomUUID(),
    });
    assert.equal(uploaded.status, 201, JSON.stringify(uploaded.body));
  }

  const chat = await http(app, {
    method: 'POST',
    url: '/v1/assistant/chat',
    token,
    headers: { 'idempotency-key': randomUUID() },
    payload: { message: 'Найди шаблон «Цитата с подбором фото (LLM tool-поиск)» и создай задачу на тему «Почему люди боятся просить о помощи».' },
  });
  assert.equal(chat.status, 200, JSON.stringify(chat.body));
  const pending = chat.body.pending_actions[0];
  assert.ok(pending);
  const confirm = await http(app, {
    method: 'POST',
    url: `/v1/assistant/confirmations/${pending.id}`,
    token,
    payload: { decision: 'confirm' },
  });
  assert.equal(confirm.status, 200, JSON.stringify(confirm.body));
  const jobId = confirm.body.job_id as string;

  const awaiting = await waitForJob(app, token, jobId, ['awaiting_selection']);
  assert.equal(awaiting.parent_job_id, null);
  assert.equal(awaiting.selected_idea_id, null);
  assert.equal(awaiting.script, undefined);
  assert.equal(awaiting.storyboard, undefined);
  assert.ok(Array.isArray(awaiting.ideas) && awaiting.ideas.length >= 1 && awaiting.ideas.length <= 3);
  assert.equal(awaiting.status, 'awaiting_selection');

  // Выбор идеи — отдельный человек-шаг (S1 endpoint), не tool.
  const ideaId = awaiting.ideas[0].idea_id;
  const select = await http(app, {
    method: 'POST',
    url: `/v1/jobs/${jobId}/select-idea`,
    token,
    headers: { 'idempotency-key': randomUUID() },
    payload: { idea_id: ideaId },
  });
  assert.equal(select.status, 202, JSON.stringify(select.body));
  // F-08: после идеи — 2 slot-ready-варианта сценария и пауза awaiting_script,
  // затем человек выбирает вариант; storyboard собирает backend.
  const awaitingScript = await waitForJob(app, token, jobId, ['awaiting_script', 'failed']);
  assert.equal(awaitingScript.status, 'awaiting_script');
  assert.equal(awaitingScript.script_variants.length, 2);
  assert.equal(awaitingScript.storyboard, undefined);
  const done = await completeScriptFlow(app, token, jobId);
  assert.equal(done.status, 'succeeded');
  assert.equal(done.selected_idea_id, ideaId);
  assert.ok(done.selected_script_variant_id);
  assert.equal(done.storyboard?.schema, 'storyboard.v3');
  assert.equal(done.storyboard?.generated_by, 'llm_tools');
  assert.equal(done.storyboard_engine, 'llm_tools');
  assert.equal(done.parent_job_id, null);
});
