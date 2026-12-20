import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import {
  completeScriptFlow,
  createJob,
  createLegacyJob,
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
import { activeTemplateInput, hasMediaBinaries, waitForDraftVersion } from '../support/media-fixtures';
import {
  generateImage,
  makeTempMediaDir,
  photoSlideshowPayload,
  photoSlideshowScenes,
  templateMediaForm,
  type MediaAssetRef,
} from '../support/s35-fixtures';

const skip = !hasDatabase || !hasMediaBinaries();

async function uploadPhoto(
  app: Awaited<ReturnType<typeof createRuntime>>['app'],
  ownerToken: string,
  image: Buffer,
  kind: 'photo' | 'meme',
  rightsConfirmed = true,
): Promise<MediaAssetRef> {
  const response = await httpMultipart(app, {
    url: '/v1/template-media',
    token: ownerToken,
    form: templateMediaForm({
      buffer: image,
      filename: `${kind}.png`,
      mime: 'image/png',
      kind,
      rightsConfirmed,
    }),
    idempotencyKey: randomUUID(),
  });
  assert.equal(response.status, 201, JSON.stringify(response.body));
  return { id: response.body.id as string, checksum: response.body.checksum as string };
}

test(
  'S3.5 templates/render: композиция, валидация 4 типов, manifest v2, archived, legacy v1-совместимость',
  { skip },
  async (t) => {
    await resetDatabase();
    const runtime = await createRuntime();
    t.after(() => runtime.close());
    const app = runtime.app;
    const ownerToken = await login(app, TEST_OWNER);
    const authorToken = await login(app, TEST_AUTHOR);
    const dir = makeTempMediaDir('reels-s35-versions-');
    t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
    const imagePath = path.join(dir, 'asset.png');
    assert.equal(generateImage(imagePath, 64, 64), true);
    const image = fs.readFileSync(imagePath);

    const photos = [
      await uploadPhoto(app, ownerToken, image, 'photo'),
      await uploadPhoto(app, ownerToken, image, 'photo'),
      await uploadPhoto(app, ownerToken, image, 'photo'),
    ];
    const unconfirmed = await uploadPhoto(app, ownerToken, image, 'photo', false);
    const archivedAsset = await uploadPhoto(app, ownerToken, image, 'photo');
    const meme = await uploadPhoto(app, ownerToken, image, 'meme');
    const archivedPatch = await http(app, {
      method: 'PATCH',
      url: `/v1/template-media/${archivedAsset.id}`,
      token: ownerToken,
      payload: { status: 'archived' },
    });
    assert.equal(archivedPatch.status, 200);

    // author не создаёт шаблоны/версии.
    const authorCreate = await http(app, {
      method: 'POST',
      url: '/v1/templates',
      token: authorToken,
      payload: photoSlideshowPayload(photos, { status: 'active' }),
    });
    assert.equal(authorCreate.status, 403);

    // Валидная версия photo_slideshow с 3 фото и 4 сценами.
    const created = await http(app, {
      method: 'POST',
      url: '/v1/templates',
      token: ownerToken,
      payload: photoSlideshowPayload(photos, { status: 'active' }),
    });
    assert.equal(created.status, 201, JSON.stringify(created.body));
    assert.equal(created.body.composition_type, 'photo_slideshow');
    assert.equal(created.body.design_code_version, 'design-code.v1');
    assert.equal(created.body.sceneCount, 4);
    assert.equal(created.body.composition.scenes.length, 4);
    assert.equal(created.body.composition.timing_source, 'template');
    assert.equal(created.body.composition.scenes[0].media[0].mute, true);
    const templateId = created.body.id as string;

    const versionsList = await http(app, {
      method: 'GET',
      url: `/v1/templates/${templateId}/versions`,
      token: ownerToken,
    });
    assert.equal(versionsList.status, 200);
    assert.equal(versionsList.body.items.length, 1);
    assert.equal(versionsList.body.items[0].composition_type, 'photo_slideshow');

    const authorActive = await http(app, { method: 'GET', url: '/v1/templates', token: authorToken });
    assert.ok(authorActive.body.items.some((item: any) => item.id === templateId));
    const authorEdits = await http(app, {
      method: 'POST',
      url: `/v1/templates/${templateId}/versions`,
      token: authorToken,
      payload: photoSlideshowPayload(photos),
    });
    assert.equal(authorEdits.status, 403);

    // Новая неизменяемая версия 4 типов; старая версия не переписана.
    const v2Created = await http(app, {
      method: 'POST',
      url: `/v1/templates/${templateId}/versions`,
      token: ownerToken,
      payload: photoSlideshowPayload(photos, { title: 'Фикстура photo_slideshow S3.5 v2' }),
    });
    assert.equal(v2Created.status, 201, JSON.stringify(v2Created.body));
    assert.equal(v2Created.body.version, 'v2');
    assert.equal(v2Created.body.composition_type, 'photo_slideshow');
    assert.equal(v2Created.body.composition.scenes.length, 4);
    const afterV2 = await http(app, {
      method: 'GET',
      url: `/v1/templates/${templateId}/versions`,
      token: ownerToken,
    });
    assert.equal(afterV2.status, 200);
    assert.equal(afterV2.body.items.length, 2);
    const storedV1 = afterV2.body.items.find((item: any) => item.version === 'v1');
    const storedV2 = afterV2.body.items.find((item: any) => item.version === 'v2');
    assert.equal(storedV1.title, 'Фикстура photo_slideshow S3.5', 'старая версия не переписана');
    assert.equal(storedV1.composition.scenes.length, 4);
    assert.equal(storedV2.title, 'Фикстура photo_slideshow S3.5 v2');
    // Откат версии 4 типов к legacy-версии без конфига запрещён.
    const downgrade = await http(app, {
      method: 'POST',
      url: `/v1/templates/${templateId}/versions`,
      token: ownerToken,
      payload: activeTemplateInput(),
    });
    assert.equal(downgrade.status, 422);
    assert.equal(downgrade.body.error.code, 'TEMPLATE_INVALID');

    // Негативные конфиги: явные коды 4xx до создания версии/draft.
    const twoScenesPayload = photoSlideshowPayload(photos, {
      durationSec: 2,
      sceneCount: 2,
      composition: { timing_source: 'template', scenes: photoSlideshowScenes(photos).slice(0, 2) },
    });
    const badMuteComposition = photoSlideshowPayload(photos);
    (badMuteComposition.composition as any).scenes[0].media[0].mute = false;
    const cases: Array<{ name: string; payload: Record<string, unknown>; code: string }> = [
      {
        name: 'неизвестный composition_type',
        payload: photoSlideshowPayload(photos, { composition_type: 'list_points' }),
        code: 'COMPOSITION_UNSUPPORTED',
      },
      {
        name: '2 сцены',
        payload: twoScenesPayload,
        code: 'TEMPLATE_INVALID',
      },
      {
        name: 'сумма сцен != durationSec',
        payload: photoSlideshowPayload(photos, { durationSec: 5 }),
        code: 'TEMPLATE_INVALID',
      },
      {
        name: 'category не согласована с типом',
        payload: photoSlideshowPayload(photos, { composition_type: 'quote_card' }),
        code: 'TEMPLATE_INVALID',
      },
      {
        name: 'палитра 1 цвет',
        payload: photoSlideshowPayload(photos, { colorPalette: ['#111111'] }),
        code: 'TEMPLATE_INVALID',
      },
      {
        name: 'шрифт вне allowlist',
        payload: photoSlideshowPayload(photos, { fonts: ['Arial'] }),
        code: 'TEMPLATE_INVALID',
      },
      {
        name: 'не-текстовый слот',
        payload: photoSlideshowPayload(photos, {
          slots: [
            { id: 'image', kind: 'image', required: false, description: 'картинка' },
            { id: 'hook_text', kind: 'text', required: true, maxChars: 80, description: 'Хук' },
            { id: 'quote_text', kind: 'text', required: true, maxChars: 120, description: 'Текст' },
            { id: 'source_note', kind: 'text', required: false, maxChars: 80, description: 'Подпись' },
            { id: 'cta', kind: 'text', required: true, maxChars: 60, description: 'CTA' },
          ],
        }),
        code: 'TEMPLATE_INVALID',
      },
      {
        name: 'mute=false',
        payload: badMuteComposition,
        code: 'TEMPLATE_AUDIO_UNSUPPORTED',
      },
      {
        name: 'checksum не совпадает',
        payload: photoSlideshowPayload([photos[0]!, photos[1]!, { ...photos[2]!, checksum: '0'.repeat(64) }]),
        code: 'TEMPLATE_MEDIA_CHECKSUM_MISMATCH',
      },
      {
        name: 'права не подтверждены',
        payload: photoSlideshowPayload([photos[0]!, photos[1]!, unconfirmed]),
        code: 'TEMPLATE_MEDIA_RIGHTS_REQUIRED',
      },
      {
        name: 'медиа в архиве',
        payload: photoSlideshowPayload([photos[0]!, photos[1]!, archivedAsset]),
        code: 'TEMPLATE_MEDIA_UNAVAILABLE',
      },
      {
        name: 'kind недопустим для типа',
        payload: photoSlideshowPayload([photos[0]!, photos[1]!, meme]),
        code: 'TEMPLATE_MEDIA_UNSUPPORTED',
      },
    ];
    for (const testCase of cases) {
      const response = await http(app, {
        method: 'POST',
        url: '/v1/templates',
        token: ownerToken,
        payload: testCase.payload,
      });
      assert.equal(response.status, 422, `${testCase.name}: ${JSON.stringify(response.body)}`);
      assert.equal(response.body.error.code, testCase.code, `${testCase.name}: ${JSON.stringify(response.body)}`);
    }

    // job → раскадровка → render: manifest v2 без молчаливого ffmpeg/апгрейда v1.
    const createJobResponse = await createLegacyJob(app, authorToken, templateId, randomUUID());
    assert.equal(createJobResponse.status, 202, JSON.stringify(createJobResponse.body));
    const jobId = createJobResponse.body.job_id as string;
    const awaiting = await waitForJob(app, authorToken, jobId, ['awaiting_selection']);
    const select = await http(app, {
      method: 'POST',
      url: `/v1/jobs/${jobId}/select-idea`,
      token: authorToken,
      headers: { 'idempotency-key': randomUUID() },
      payload: { idea_id: awaiting.ideas[0].idea_id },
    });
    assert.equal(select.status, 202, JSON.stringify(select.body));
    const done = await completeScriptFlow(app, authorToken, jobId);
    assert.equal(done.storyboard.scenes.length, 4);

    // B-S35-v1.2-1=A / D-15: для 4 типов смена шаблона/версии на рендере
    // отклоняется; шаблон/версия берутся из job.
    const changeTemplate = await http(app, {
      method: 'POST',
      url: `/v1/jobs/${jobId}/render`,
      token: authorToken,
      headers: { 'idempotency-key': randomUUID() },
      payload: { template_id: randomUUID(), music_track_id: null },
    });
    assert.equal(changeTemplate.status, 422, JSON.stringify(changeTemplate.body));
    assert.equal(changeTemplate.body.error.code, 'TEMPLATE_INCOMPATIBLE');
    const changeVersion = await http(app, {
      method: 'POST',
      url: `/v1/jobs/${jobId}/render`,
      token: authorToken,
      headers: { 'idempotency-key': randomUUID() },
      payload: { template_version: 'v1', music_track_id: null },
    });
    assert.equal(changeVersion.status, 422, JSON.stringify(changeVersion.body));
    assert.equal(changeVersion.body.error.code, 'TEMPLATE_INCOMPATIBLE');

    const renderKey = randomUUID();
    const render = await http(app, {
      method: 'POST',
      url: `/v1/jobs/${jobId}/render`,
      token: authorToken,
      headers: { 'idempotency-key': renderKey },
      payload: { music_track_id: null },
    });
    assert.equal(render.status, 202, JSON.stringify(render.body));
    const draftId = render.body.draft_id as string;
    const versionId = render.body.draft_version_id as string;
    const replay = await http(app, {
      method: 'POST',
      url: `/v1/jobs/${jobId}/render`,
      token: authorToken,
      headers: { 'idempotency-key': renderKey },
      payload: { music_track_id: null },
    });
    assert.equal(replay.status, 202);
    assert.equal(replay.body.draft_version_id, versionId, 'Idempotency-Key не создал дубль версии');

    const version = await waitForDraftVersion(app, authorToken, draftId, 1, ['ready', 'failed'], 60_000);
    const manifest = version.manifest as any;
    assert.equal(manifest.schema_version, 'render-manifest.v2');
    assert.equal(manifest.engine, 'remotion');
    assert.equal(manifest.composition_type, 'photo_slideshow');
    assert.equal(manifest.design_code_version, 'design-code.v1');
    assert.ok(manifest.bundle_version);
    assert.equal(manifest.timing_source, 'template');
    assert.deepEqual(manifest.safe_zones, { top_px: 250, bottom_px: 350, side_px: 60 });
    assert.equal(manifest.output.width, 1080);
    assert.equal(manifest.output.height, 1920);
    assert.equal(manifest.output.fps, 30);
    assert.equal(manifest.output.aspect_ratio, '9:16');
    assert.equal(manifest.scenes.length, 4);
    assert.deepEqual(
      manifest.scenes.map((scene: any) => scene.duration_sec),
      [1, 1, 1, 1],
    );
    for (const index of [0, 1, 2]) {
      const scene = manifest.scenes[index];
      assert.equal(scene.background.type, 'media');
      assert.equal(scene.media.length, 1);
      assert.equal(scene.media[0].kind, 'photo');
      assert.equal(scene.media[0].mute, true);
      assert.equal(scene.media[0].checksum, photos[index]!.checksum);
      assert.ok(scene.text[0].plate, 'текст на фото идёт на подложке');
      assert.ok(scene.text[0].layout.lines.length >= 1);
    }
    assert.equal(manifest.scenes[3].background.type, 'color');
    assert.equal(manifest.scenes[3].media.length, 0);
    assert.equal(manifest.scenes[3].text[0].plate, null);
    assert.ok(manifest.allowed_operations.includes('remotion_composition'));
    assert.ok(!JSON.stringify(manifest).includes('storage_key'), 'manifest media не содержит storage_key');
    assert.match(manifest.checksum, /^[0-9a-f]{64}$/);
    if (version.status === 'failed') {
      assert.match(
        `${version.error_code}:${version.error_message}`,
        /Remotion|MANIFEST_INVALID|RENDER_FAILED/,
        'v2 не должен молча рендериться ffmpeg-путём',
      );
    }

    // Архив используемого медиа: новая draft-версия/рендер даёт явную ошибку, подмены нет.
    const archiveAsset = await http(app, {
      method: 'PATCH',
      url: `/v1/template-media/${photos[0]!.id}`,
      token: ownerToken,
      payload: { status: 'archived' },
    });
    assert.equal(archiveAsset.status, 200);
    const archivedAssetRender = await http(app, {
      method: 'POST',
      url: `/v1/drafts/${draftId}/versions`,
      token: authorToken,
      headers: { 'idempotency-key': randomUUID() },
      payload: { music_track_id: null },
    });
    assert.equal(archivedAssetRender.status, 422, JSON.stringify(archivedAssetRender.body));
    assert.equal(archivedAssetRender.body.error.code, 'TEMPLATE_MEDIA_UNAVAILABLE');
    const draftAfterAssetArchive = await http(app, { method: 'GET', url: `/v1/drafts/${draftId}`, token: authorToken });
    assert.equal(draftAfterAssetArchive.body.versions.length, 1, 'ошибка медиа не создала версию/рендер');
    const restoreAsset = await http(app, {
      method: 'PATCH',
      url: `/v1/template-media/${photos[0]!.id}`,
      token: ownerToken,
      payload: { status: 'active' },
    });
    assert.equal(restoreAsset.status, 200);

    // archived: новые job/render отклоняются; старые job/draft/manifest читаемы.
    const archive = await http(app, {
      method: 'PATCH',
      url: `/v1/templates/${templateId}`,
      token: ownerToken,
      payload: { status: 'archived' },
    });
    assert.equal(archive.status, 200);
    const renderArchived = await http(app, {
      method: 'POST',
      url: `/v1/jobs/${jobId}/render`,
      token: authorToken,
      headers: { 'idempotency-key': randomUUID() },
      payload: { music_track_id: null },
    });
    assert.equal(renderArchived.status, 422);
    assert.equal(renderArchived.body.error.code, 'TEMPLATE_INCOMPATIBLE');
    const jobWithArchived = await createJob(app, authorToken, templateId, randomUUID());
    assert.equal(jobWithArchived.status, 422);
    assert.equal(jobWithArchived.body.error.code, 'TEMPLATE_INCOMPATIBLE');

    const draftAfterArchive = await http(app, { method: 'GET', url: `/v1/drafts/${draftId}`, token: authorToken });
    assert.equal(draftAfterArchive.status, 200);
    assert.equal(draftAfterArchive.body.versions.length, 1, 'новый render не создал draft-версию');
    const oldVersion = await http(app, {
      method: 'GET',
      url: `/v1/drafts/${draftId}/versions/1`,
      token: authorToken,
    });
    assert.equal(oldVersion.status, 200);
    assert.equal(oldVersion.body.manifest.schema_version, 'render-manifest.v2');
    assert.equal(oldVersion.body.manifest.checksum, manifest.checksum, 'старый manifest не переписан');
    const oldJob = await http(app, { method: 'GET', url: `/v1/jobs/${jobId}`, token: authorToken });
    assert.equal(oldJob.status, 200);
    const authorAfterArchive = await http(app, { method: 'GET', url: '/v1/templates', token: authorToken });
    assert.ok(!authorAfterArchive.body.items.some((item: any) => item.id === templateId));
  },
);
