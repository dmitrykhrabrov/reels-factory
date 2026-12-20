import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import {
  createJob,
  createRuntime,
  hasDatabase,
  http,
  httpMultipart,
  login,
  resetDatabase,
  selectScriptVariant,
  testBaseUrl,
  TEST_AUTHOR,
  TEST_OWNER,
  waitForJob,
} from '../support/harness';
import { SEED_MEDIA_RAG_TEMPLATE_IDS } from '../../src/seed/seed-data';

const skip = !hasDatabase;

/** Минимальный PNG-заголовок (image-probe читает сигнатуру/IHDR); CRC не проверяется. */
function pngBytes(width: number, height: number): Buffer {
  const buffer = Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Wl2n1cAAAAASUVORK5CYII=',
    'base64',
  );
  buffer.writeUInt32BE(width, 16);
  buffer.writeUInt32BE(height, 20);
  return buffer;
}

function mediaForm(input: {
  buffer: Buffer;
  filename: string;
  mime: string;
  kind: string;
  source: string;
  title?: string;
  description?: string;
  texts?: Array<{ field: string; text: string }>;
  rightsConfirmed?: boolean;
  ownerRisk?: boolean;
}): FormData {
  const form = new FormData();
  form.append('file', new Blob([input.buffer], { type: input.mime }), input.filename);
  form.append('kind', input.kind);
  form.append('source', input.source);
  if (input.title) form.append('title', input.title);
  if (input.description) form.append('description', input.description);
  form.append(
    'metadata',
    JSON.stringify({
      language: 'ru',
      texts: input.texts ?? [],
      rights_confirmed: input.rightsConfirmed ?? false,
      owner_risk: input.ownerRisk ?? false,
      rights_basis: input.rightsConfirmed ? 'Синтетическая тестовая фикстура' : undefined,
      owner_risk_basis: input.ownerRisk ? 'Явный риск владельца для теста' : undefined,
      license: 'CC-BY-4.0',
      attribution: 'test fixture',
    }),
  );
  return form;
}

async function rawGet(baseUrl: string, url: string, token: string, headers: Record<string, string> = {}) {
  const response = await fetch(`${baseUrl}${url}`, {
    headers: { authorization: `Bearer ${token}`, ...headers },
  });
  return { status: response.status, headers: response.headers, body: Buffer.from(await response.arrayBuffer()) };
}

test(
  'Media-RAG (ADR-025): owner-импорт photo, дедуп/идемпотентность, приватный S3/API, права, assistant search-tool и storyboard.v3 с tool-поиском',
  { skip },
  async (t) => {
    await resetDatabase();
    const runtime = await createRuntime({ MEDIA_VECTOR_MIN_SCORE: '0', MEDIA_MUSIC_MIN_SCORE: '0' });
    t.after(() => runtime.close());
    const app = runtime.app;
    const baseUrl = testBaseUrl(app);
    const ownerToken = await login(app, TEST_OWNER);
    const authorToken = await login(app, TEST_AUTHOR);

    // author не имеет доступа к owner-контуру.
    const authorUpload = await httpMultipart(app, {
      url: '/v1/media-library/assets',
      token: authorToken,
      form: mediaForm({
        buffer: pngBytes(8, 8),
        filename: 'a.png',
        mime: 'image/png',
        kind: 'photo',
        source: 'coco',
        rightsConfirmed: true,
      }),
      idempotencyKey: randomUUID(),
    });
    assert.equal(authorUpload.status, 403);

    const photoBuffers = [pngBytes(8, 8), pngBytes(9, 8), pngBytes(10, 8)];
    const assetIds: string[] = [];
    for (const [index, buffer] of photoBuffers.entries()) {
      const uploaded = await httpMultipart(app, {
        url: '/v1/media-library/assets',
        token: ownerToken,
        form: mediaForm({
          buffer,
          filename: `photo-${index}.png`,
          mime: 'image/png',
          kind: 'photo',
          source: 'coco',
          title: 'Почему люди боятся просить о помощи',
          description: 'Офис, поддержка, просьба о помощи',
          texts: [{ field: 'caption', text: 'Почему люди боятся просить о помощи' }],
          rightsConfirmed: true,
        }),
        idempotencyKey: randomUUID(),
      });
      assert.equal(uploaded.status, 201, JSON.stringify(uploaded.body));
      assert.equal(uploaded.body.status, 'active', 'права подтверждены → активен');
      assert.equal(uploaded.body.created, true);
      assetIds.push(uploaded.body.asset_id as string);
    }

    // Повтор того же файла (источник+checksum) не создаёт дубль.
    const duplicate = await httpMultipart(app, {
      url: '/v1/media-library/assets',
      token: ownerToken,
      form: mediaForm({
        buffer: photoBuffers[0]!,
        filename: 'photo-0-copy.png',
        mime: 'image/png',
        kind: 'photo',
        source: 'coco',
        title: 'Почему люди боятся просить о помощи',
        rightsConfirmed: true,
      }),
      idempotencyKey: randomUUID(),
    });
    assert.equal(duplicate.status, 201);
    assert.equal(duplicate.body.created, false);
    assert.equal(duplicate.body.asset_id, assetIds[0]);

    // Метаданные без storage_key/публичного URL; author — 403.
    const meta = await http(app, {
      method: 'GET',
      url: `/v1/media-library/assets/${assetIds[0]}`,
      token: ownerToken,
    });
    assert.equal(meta.status, 200);
    assert.equal(meta.body.kind, 'photo');
    assert.equal(meta.body.duration_sec, null);
    assert.equal('storage_key' in meta.body, false);
    assert.equal('storageKey' in meta.body, false);
    assert.equal(meta.body.rights_confirmed, true);
    const authorList = await http(app, { method: 'GET', url: '/v1/media-library/assets', token: authorToken });
    assert.equal(authorList.status, 403);

    const list = await http(app, {
      method: 'GET',
      url: '/v1/media-library/assets?kind=photo&source=coco&status=active',
      token: ownerToken,
    });
    assert.equal(list.status, 200);
    assert.ok(list.body.items.length >= 3);

    // Файл через API с Range; приватный S3 не публикуется.
    const file = await rawGet(baseUrl, `/v1/media-library/assets/${assetIds[0]}/file`, ownerToken);
    assert.equal(file.status, 200);
    assert.equal(file.body.length, photoBuffers[0]!.length);
    const ranged = await rawGet(baseUrl, `/v1/media-library/assets/${assetIds[0]}/file`, ownerToken, {
      range: 'bytes=0-3',
    });
    assert.equal(ranged.status, 206);
    assert.equal(ranged.body.length, 4);
    const authorFile = await rawGet(baseUrl, `/v1/media-library/assets/${assetIds[0]}/file`, authorToken);
    assert.equal(authorFile.status, 403);

    // Assistant: 4 read-only search-tool доступны, tool_call фиксируется.
    const chat = await http(app, {
      method: 'POST',
      url: '/v1/assistant/chat',
      token: authorToken,
      headers: { 'idempotency-key': randomUUID() },
      payload: { message: 'Найди мне фото про помощь' },
    });
    assert.equal(chat.status, 200, JSON.stringify(chat.body));
    assert.equal(chat.body.reply.no_answer_reason, null);
    assert.ok(chat.body.reply.answer.includes('Найдено медиа'));
    const thread = await http(app, {
      method: 'GET',
      url: `/v1/assistant/threads/${chat.body.thread_id}`,
      token: authorToken,
    });
    assert.equal(thread.status, 200);
    const toolCalls = thread.body.tool_calls as Array<{ tool_name: string; status: string }>;
    assert.ok(toolCalls.some((call) => call.tool_name === 'search_photo_images' && call.status === 'succeeded'));

    // Новый job по шаблону llm_tools: fake-LLM вызывает tool-поиск и формирует storyboard.v3.
    const created = await createJob(app, authorToken, SEED_MEDIA_RAG_TEMPLATE_IDS.quote_card, randomUUID());
    assert.equal(created.status, 202, JSON.stringify(created.body));
    const awaiting = await waitForJob(app, authorToken, created.body.job_id, ['awaiting_selection', 'failed']);
    assert.equal(awaiting.status, 'awaiting_selection', JSON.stringify(awaiting.error));
    const selection = await http(app, {
      method: 'POST',
      url: `/v1/jobs/${created.body.job_id}/select-idea`,
      token: authorToken,
      headers: { 'idempotency-key': randomUUID() },
      payload: { idea_id: awaiting.ideas[0].idea_id },
    });
    assert.equal(selection.status, 202);
    const scriptJob = await waitForJob(app, authorToken, created.body.job_id, ['awaiting_script', 'failed']);
    assert.equal(scriptJob.status, 'awaiting_script', JSON.stringify(scriptJob.error));
    const variant = (scriptJob.script_variants as Array<{ id: string; status: string }>).find(
      (item) => item.status === 'active',
    );
    assert.ok(variant);
    const selected = await selectScriptVariant(app, authorToken, created.body.job_id, variant!.id);
    assert.equal(selected.status, 202);
    const storyboardJob = await waitForJob(app, authorToken, created.body.job_id, ['succeeded', 'failed']);
    assert.equal(storyboardJob.status, 'succeeded', JSON.stringify(storyboardJob.error));
    assert.equal(storyboardJob.storyboard.schema, 'storyboard.v3');
    assert.equal(storyboardJob.storyboard.generated_by, 'llm_tools');
    assert.equal(storyboardJob.storyboard_engine, 'llm_tools');
    assert.equal(storyboardJob.storyboard.timing_source, 'model');
    assert.equal(storyboardJob.storyboard.template.id, SEED_MEDIA_RAG_TEMPLATE_IDS.quote_card);
    const storyboardAssetIds = new Set<string>();
    for (const scene of storyboardJob.storyboard.scenes) {
      for (const media of scene.media) {
        storyboardAssetIds.add(media.asset_id);
        assert.ok(media.checksum && media.preview_url);
        assert.equal('storage_key' in media, false);
      }
    }
    assert.ok(storyboardAssetIds.size > 0);
    for (const id of storyboardAssetIds) assert.ok(assetIds.includes(id), 'asset_id только из выдачи tool-поиска');
    assert.equal(storyboardJob.storyboard.audio, null, 'музыки в пуле нет → audio=null (без озвучки)');
    assert.ok(storyboardJob.storyboard.warnings.some((warning: { code: string }) => warning.code === 'AUDIO_FALLBACK'));

    // Job-scoped файл storyboard: author job получает, чужой (owner другого профиля нет) — по правам; owner — да.
    const storyboardAsset = [...storyboardAssetIds][0]!;
    const jobFile = await rawGet(
      baseUrl,
      `/v1/jobs/${created.body.job_id}/storyboard/assets/${storyboardAsset}/file`,
      authorToken,
    );
    assert.equal(jobFile.status, 200);

    // До подтверждения рендер не создан; POST render подтверждает и создаёт render-manifest.v3.
    const render = await http(app, {
      method: 'POST',
      url: `/v1/jobs/${created.body.job_id}/render`,
      token: authorToken,
      headers: { 'idempotency-key': randomUUID() },
      payload: {},
    });
    assert.equal(render.status, 202, JSON.stringify(render.body));
    const drafts = await http(app, {
      method: 'GET',
      url: `/v1/jobs/${created.body.job_id}/drafts`,
      token: authorToken,
    });
    assert.equal(drafts.status, 200);
    assert.ok(drafts.body.items.length >= 1);
    const draft = await http(app, {
      method: 'GET',
      url: `/v1/drafts/${drafts.body.items[0].id}`,
      token: authorToken,
    });
    assert.equal(draft.status, 200);
    const version = draft.body.versions[0];
    assert.equal(version.manifest.schema_version, 'render-manifest.v3');
    assert.equal(version.manifest.storyboard_engine, 'llm_tools');
    assert.equal(version.manifest.timing_source, 'model');

    // music_track_id для нового job отклоняется.
    const badRender = await http(app, {
      method: 'POST',
      url: `/v1/jobs/${created.body.job_id}/render`,
      token: authorToken,
      headers: { 'idempotency-key': randomUUID() },
      payload: { music_track_id: '11111111-1111-4111-8111-111111111111' },
    });
    assert.equal(badRender.status, 400);
    assert.equal(badRender.body.error.code, 'MUSIC_SOURCE_UNSUPPORTED');

    // Наблюдаемость: события storyboard/tool-call без storage_key/сырых промптов.
    const events = await http(app, {
      method: 'GET',
      url: `/v1/jobs/${created.body.job_id}/events`,
      token: ownerToken,
    });
    assert.equal(events.status, 200);
    const names = (events.body.items as Array<{ event: string; payload: Record<string, unknown> | null }>).map(
      (item) => item.event,
    );
    assert.ok(names.includes('storyboard.tool_call'));
    assert.ok(names.includes('storyboard.generated'));
    assert.ok(names.includes('storyboard.validated'));
    assert.ok(names.includes('storyboard.confirmed'));
    const serialized = JSON.stringify(events.body.items);
    assert.ok(!serialized.includes('storage_key'));
    assert.ok(!serialized.includes('storageKey'));
  },
);
