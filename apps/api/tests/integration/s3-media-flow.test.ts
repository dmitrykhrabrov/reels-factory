import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import {
  completeScriptFlow,
  createJob,
  createLegacyJob,
  createRuntime,
  hasDatabase,
  http,
  httpMultipart,
  httpRaw,
  login,
  resetDatabase,
  testBaseUrl,
  TEST_AUTHOR,
  TEST_OWNER,
  waitForJob,
} from '../support/harness';
import {
  activeTemplateInput,
  hasMediaBinaries,
  makeToneWav,
  waitForDraftVersion,
} from '../support/media-fixtures';
import { makeScene, quoteCardPayload, textSlot } from '../support/s35-fixtures';
import { sqlRows } from '../support/rag-fixtures';
import { RenderService } from '../../src/media/render.service';
import type { RemotionRendererPort } from '../../src/media/render-engine.port';

const skip = !hasDatabase || !hasMediaBinaries();

async function preview(
  baseUrl: string,
  path: string,
  token: string | null,
  range?: string,
): Promise<{ status: number; headers: Headers; body: Buffer }> {
  const headers = new Headers();
  if (token) headers.set('authorization', `Bearer ${token}`);
  if (range) headers.set('range', range);
  const response = await fetch(`${baseUrl}${path}`, { headers });
  return {
    status: response.status,
    headers: response.headers,
    body: Buffer.from(await response.arrayBuffer()),
  };
}

function musicForm(wav: Buffer, title = 'Синтетический тон S3'): FormData {
  const form = new FormData();
  form.append('file', new Blob([new Uint8Array(wav)], { type: 'audio/wav' }), 'tone.wav');
  form.append('title', title);
  form.append('artist', 'Тестовый владелец');
  form.append('mood', 'calm');
  form.append('rights', 'own');
  form.append('rights_basis', 'Собственный синтетический тон для теста');
  form.append('rights_confirmed', 'true');
  return form;
}

test(
  'S3 media: шаблоны/версии/статусы, музыка, render 9:16, ревью с Idempotency-Key, rework, экспорт/скачивание',
  { skip },
  async (t) => {
    await resetDatabase();
    const runtime = await createRuntime();
    t.after(() => runtime.close());
    const app = runtime.app;
    const ownerToken = await login(app, TEST_OWNER);
    const authorToken = await login(app, TEST_AUTHOR);
    const baseUrl = testBaseUrl(app);
    const ownerMe = await http(app, { method: 'GET', url: '/v1/me', token: ownerToken });
    assert.equal(ownerMe.status, 200);
    const ownerUserId = ownerMe.body.id as string;
    const roles = await sqlRows<{ role: string }>('SELECT DISTINCT role FROM users ORDER BY role');
    assert.deepEqual(
      roles.map((row) => row.role),
      ['author', 'owner'],
      'seed не активирует роль reviewer',
    );

    // Новый путь S3.5 вместо legacy ffmpeg: 4-типовый quote_card, 3 сцены по 5 с.
    // Рендер-порт Remotion здесь — тестовый stub через ffmpeg (интеграция пайплайна).
    const workerRender = runtime.workerApp.get(RenderService);
    const holder = workerRender as unknown as { remotion: RemotionRendererPort };
    const originalRemotion = holder.remotion;
    holder.remotion = {
      engine: 'remotion',
      async render(input) {
        const duration = input.manifest.scenes.reduce((sum, scene) => sum + scene.duration_sec, 0);
        const ffmpeg = process.env.FFMPEG_PATH || 'ffmpeg';
        const result = spawnSync(
          ffmpeg,
          [
            '-y',
            '-hide_banner',
            '-loglevel',
            'error',
            '-f',
            'lavfi',
            '-i',
            `color=c=green:s=1080x1920:r=30:d=${duration}`,
            '-c:v',
            'libx264',
            '-preset',
            'ultrafast',
            '-pix_fmt',
            'yuv420p',
            '-an',
            '-movflags',
            '+faststart',
            input.output_file,
          ],
          { stdio: 'ignore', windowsHide: true },
        );
        assert.equal(result.status, 0, 'stub-рендерер подготовил видео');
        return { video_file: input.output_file };
      },
    };
    t.after(() => {
      holder.remotion = originalRemotion;
    });

    const templateSlots = [
      textSlot('hook_text', true, 13, 'Хук'),
      textSlot('quote_text', true, 35, 'Цитата'),
      textSlot('cta', true, 20, 'CTA'),
    ];
    const templateScenes = [
      makeScene(1, 5, [{ slot_id: 'hook_text', role: 'hook' }]),
      makeScene(2, 5, [{ slot_id: 'quote_text', role: 'quote' }]),
      makeScene(3, 5, [{ slot_id: 'cta', role: 'cta' }]),
    ];
    const s3TemplatePayload = quoteCardPayload({
      title: 'Короткая цитата S3',
      description: 'Шаблон S3 media: 3 сцены, quote_card',
      durationSec: 15,
      sceneCount: 3,
      slots: templateSlots,
      composition: { timing_source: 'template', scenes: templateScenes },
    });

    // ---------- S1-шаблоны и backfill версий сохранены ----------
    const authorTemplates = await http(app, { method: 'GET', url: '/v1/templates', token: authorToken });
    assert.equal(authorTemplates.status, 200);
    assert.ok(authorTemplates.body.items.length >= 2, 'S1/S3.5-шаблоны сохранены (active 4 типов)');
    const seedTemplateId = authorTemplates.body.items[0].id as string;
    const seedVersions = await http(app, {
      method: 'GET',
      url: `/v1/templates/${seedTemplateId}/versions`,
      token: ownerToken,
    });
    assert.equal(seedVersions.status, 200);
    assert.ok(seedVersions.body.items.length >= 1, 'backfill template_versions выполнен');
    assert.equal(seedVersions.body.items[0].id, seedTemplateId);
    assert.ok(seedVersions.body.items[0].version);

    // ---------- owner-only управление шаблонами ----------
    const authorCreate = await http(app, {
      method: 'POST',
      url: '/v1/templates',
      token: authorToken,
      payload: s3TemplatePayload,
    });
    assert.equal(authorCreate.status, 403);

    const created = await http(app, {
      method: 'POST',
      url: '/v1/templates',
      token: ownerToken,
      payload: s3TemplatePayload,
    });
    assert.equal(created.status, 201, JSON.stringify(created.body));
    assert.equal(created.body.status, 'draft');
    assert.equal(created.body.version, 'v1');
    const templateId = created.body.id as string;

    const authorDraftList = await http(app, { method: 'GET', url: '/v1/templates', token: authorToken });
    assert.ok(!authorDraftList.body.items.some((item: any) => item.id === templateId), 'draft не виден author');

    const v2Input = { ...s3TemplatePayload, title: 'Короткая цитата S3 v2' };
    const v2Created = await http(app, {
      method: 'POST',
      url: `/v1/templates/${templateId}/versions`,
      token: ownerToken,
      payload: v2Input,
    });
    assert.equal(v2Created.status, 201, JSON.stringify(v2Created.body));
    assert.equal(v2Created.body.version, 'v2');
    assert.equal(v2Created.body.id, templateId);

    const versions = await http(app, {
      method: 'GET',
      url: `/v1/templates/${templateId}/versions`,
      token: ownerToken,
    });
    assert.equal(versions.status, 200);
    assert.equal(versions.body.items.length, 2);
    const storedV1 = versions.body.items.find((item: any) => item.version === 'v1');
    const storedV2 = versions.body.items.find((item: any) => item.version === 'v2');
    assert.equal(storedV1?.title, 'Короткая цитата S3', 'старая версия/снимок не переписан');
    assert.equal(storedV2?.title, 'Короткая цитата S3 v2');

    for (const request of [
      { method: 'POST' as const, url: `/v1/templates/${templateId}/versions`, payload: v2Input },
      { method: 'PATCH' as const, url: `/v1/templates/${templateId}`, payload: { status: 'active' } },
    ]) {
      const forbidden = await http(app, { ...request, token: authorToken });
      assert.equal(forbidden.status, 403, `author не управляет шаблоном: ${request.method} ${request.url}`);
    }

    const activated = await http(app, {
      method: 'PATCH',
      url: `/v1/templates/${templateId}`,
      token: ownerToken,
      payload: { status: 'active' },
    });
    assert.equal(activated.status, 200, JSON.stringify(activated.body));
    assert.equal(activated.body.status, 'active');
    assert.equal(activated.body.version, 'v2');

    const authorActiveList = await http(app, { method: 'GET', url: '/v1/templates', token: authorToken });
    assert.ok(authorActiveList.body.items.some((item: any) => item.id === templateId), 'active виден author');

    // ---------- job и render ----------
    const createdJob = await createLegacyJob(app, authorToken, templateId, randomUUID());
    assert.equal(createdJob.status, 202, JSON.stringify(createdJob.body));
    const jobId = createdJob.body.job_id as string;
    const awaiting = await waitForJob(app, authorToken, jobId, ['awaiting_selection']);
    const select = await http(app, {
      method: 'POST',
      url: `/v1/jobs/${jobId}/select-idea`,
      token: authorToken,
      headers: { 'idempotency-key': randomUUID() },
      payload: { idea_id: awaiting.ideas[0].idea_id },
    });
    assert.equal(select.status, 202, JSON.stringify(select.body));
    const job = await completeScriptFlow(app, authorToken, jobId);
    assert.equal(job.storyboard.template_id, templateId);
    assert.equal(job.storyboard.template_version, 'v2');
    assert.equal(job.storyboard.scenes.length, 3);

    const renderKey = randomUUID();
    const render = await http(app, {
      method: 'POST',
      url: `/v1/jobs/${jobId}/render`,
      token: authorToken,
      headers: { 'idempotency-key': renderKey },
      // null — валидный music_track_id (без музыки), как в контракте string|null.
      payload: { music_track_id: null },
    });
    assert.equal(render.status, 202, JSON.stringify(render.body));
    const draftId = render.body.draft_id as string;
    const v1Id = render.body.draft_version_id as string;

    const renderReplay = await http(app, {
      method: 'POST',
      url: `/v1/jobs/${jobId}/render`,
      token: authorToken,
      headers: { 'idempotency-key': renderKey },
      payload: { music_track_id: null },
    });
    assert.equal(renderReplay.status, 202);
    assert.equal(renderReplay.body.draft_id, draftId);
    assert.equal(renderReplay.body.draft_version_id, v1Id, 'повтор не создал новую версию');

    const v1 = await waitForDraftVersion(app, authorToken, draftId, 1, ['ready', 'failed']);
    assert.equal(v1.status, 'ready', `${v1.error_code}: ${v1.error_message}`);
    assert.equal(v1.width, 1080);
    assert.equal(v1.height, 1920);
    assert.equal(v1.fps, 30);
    assert.ok(v1.duration_sec > 0 && v1.duration_sec <= 30);
    assert.equal(v1.audio, false);
    assert.equal(v1.without_music.available, true);
    assert.equal(v1.with_music.available, false);
    assert.equal(v1.music_track_id, null);
    assert.match(v1.without_music.checksum, /^[0-9a-f]{64}$/);
    assert.equal(v1.manifest.output.aspect_ratio, '9:16');
    assert.equal(v1.manifest.output.width, 1080);
    assert.equal(v1.manifest.output.height, 1920);
    assert.equal(v1.manifest.output.fps, 30);
    assert.equal(v1.manifest.variants.with_music, false);
    assert.equal(v1.ffprobe.without_music.width, 1080);
    assert.equal(v1.ffprobe.without_music.height, 1920);
    assert.equal(v1.ffprobe.without_music.fps, 30);
    assert.equal(v1.ffprobe.without_music.videoCodec, 'h264');
    assert.equal(v1.ffprobe.without_music.hasAudio, false);

    // ---------- preview до approve: inline/read-only, Range, аудит, без экспорта ----------
    const previewPath = `/v1/drafts/${draftId}/versions/1/preview`;
    const noAuthPreview = await preview(baseUrl, previewPath, null);
    assert.equal(noAuthPreview.status, 401);
    const authorPreview = await preview(baseUrl, previewPath, authorToken);
    assert.equal(authorPreview.status, 200, authorPreview.body.toString('utf8').slice(0, 200));
    assert.ok((authorPreview.headers.get('content-type') ?? '').startsWith('video/mp4'));
    const disposition = authorPreview.headers.get('content-disposition') ?? '';
    assert.match(disposition, /^inline;/);
    assert.ok(!disposition.includes('attachment'));
    assert.ok(disposition.includes('-without_music.mp4'), 'v1 без музыки: default preview = without_music');
    assert.equal(authorPreview.headers.get('cache-control'), 'private, no-store');
    assert.equal(authorPreview.headers.get('x-content-type-options'), 'nosniff');
    assert.equal(authorPreview.headers.get('accept-ranges'), 'bytes');
    assert.ok(authorPreview.body.length > 100);
    assert.equal(authorPreview.headers.get('content-length'), String(authorPreview.body.length));

    const ownerPreview = await preview(baseUrl, previewPath, ownerToken);
    assert.equal(ownerPreview.status, 200);
    assert.deepEqual(ownerPreview.body, authorPreview.body);

    const ranged = await preview(baseUrl, previewPath, authorToken, 'bytes=0-99');
    assert.equal(ranged.status, 206);
    assert.equal(ranged.headers.get('content-range'), `bytes 0-99/${authorPreview.body.length}`);
    assert.equal(ranged.headers.get('content-length'), '100');
    assert.equal(ranged.headers.get('accept-ranges'), 'bytes');
    assert.deepEqual(ranged.body, authorPreview.body.subarray(0, 100));
    assert.equal((await preview(baseUrl, previewPath, authorToken, 'bytes=50-')).status, 206);
    const suffix = await preview(baseUrl, previewPath, authorToken, 'bytes=-10');
    assert.equal(suffix.status, 206);
    assert.equal(suffix.body.length, 10);
    assert.deepEqual(suffix.body, authorPreview.body.subarray(-10));

    const badRange = await preview(
      baseUrl,
      previewPath,
      authorToken,
      `bytes=${authorPreview.body.length}-`,
    );
    assert.equal(badRange.status, 416);
    assert.equal(badRange.headers.get('content-range'), `bytes */${authorPreview.body.length}`);
    const badRangeBody = JSON.parse(badRange.body.toString('utf8')) as { error: { code: string; trace_id: string } };
    assert.equal(badRangeBody.error.code, 'PREVIEW_RANGE_NOT_SATISFIABLE');
    assert.ok(badRangeBody.error.trace_id);
    assert.equal((await preview(baseUrl, previewPath, authorToken, 'bytes=abc')).status, 416);
    assert.equal((await preview(baseUrl, previewPath, authorToken, 'bytes=0-1,4-5')).status, 416);

    const missingVariant = await preview(baseUrl, `${previewPath}?variant=with_music`, authorToken);
    assert.equal(missingVariant.status, 404);
    const missingVariantBody = JSON.parse(missingVariant.body.toString('utf8')) as { error: { code: string } };
    assert.equal(missingVariantBody.error.code, 'PREVIEW_UNAVAILABLE');
    const missingVersion = await preview(baseUrl, `/v1/drafts/${draftId}/versions/99/preview`, authorToken);
    assert.equal(missingVersion.status, 404);

    const exportsAfterPreview = await sqlRows<{ count: number }>(
      'SELECT count(*)::int AS count FROM exports WHERE draft_version_id = $1',
      [v1Id],
    );
    assert.equal(exportsAfterPreview[0]!.count, 0, 'preview не создаёт exports');
    const v1AfterPreview = await http(app, {
      method: 'GET',
      url: `/v1/drafts/${draftId}/versions/1`,
      token: authorToken,
    });
    assert.equal(v1AfterPreview.body.status, 'ready', 'preview не меняет статус версии');

    // ---------- экспорт до approve запрещён ----------
    const preExport = await http(app, {
      method: 'POST',
      url: `/v1/drafts/${draftId}/versions/1/export`,
      token: authorToken,
      headers: { 'idempotency-key': randomUUID() },
      payload: {},
    });
    assert.equal(preExport.status, 409);
    assert.equal(preExport.body.error.code, 'DRAFT_NOT_APPROVED');

    // ---------- ревью: очередь, права, reject без причины, Idempotency-Key ----------
    const queue = await http(app, { method: 'GET', url: '/v1/review/queue', token: ownerToken });
    assert.equal(queue.status, 200);
    assert.ok(queue.body.items.some((item: any) => item.draft_version_id === v1Id));
    const authorQueue = await http(app, { method: 'GET', url: '/v1/review/queue', token: authorToken });
    assert.equal(authorQueue.status, 403);

    const authorDecision = await http(app, {
      method: 'POST',
      url: `/v1/review/${v1Id}/decision`,
      token: authorToken,
      headers: { 'idempotency-key': randomUUID() },
      payload: { decision: 'approve' },
    });
    assert.equal(authorDecision.status, 403);

    const noKey = await http(app, {
      method: 'POST',
      url: `/v1/review/${v1Id}/decision`,
      token: ownerToken,
      payload: { decision: 'approve' },
    });
    assert.equal(noKey.status, 400);
    assert.equal(noKey.body.error.code, 'VALIDATION_ERROR');

    const rejectWithoutReason = await http(app, {
      method: 'POST',
      url: `/v1/review/${v1Id}/decision`,
      token: ownerToken,
      headers: { 'idempotency-key': randomUUID() },
      payload: { decision: 'reject' },
    });
    assert.equal(rejectWithoutReason.status, 400);

    const rejectKey = randomUUID();
    const rejectBody = { decision: 'reject', reason: 'Добавить музыку и пересобрать' };
    const rejected = await http(app, {
      method: 'POST',
      url: `/v1/review/${v1Id}/decision`,
      token: ownerToken,
      headers: { 'idempotency-key': rejectKey },
      payload: rejectBody,
    });
    assert.equal(rejected.status, 200, JSON.stringify(rejected.body));
    assert.equal(rejected.body.decision, 'reject');
    assert.equal(rejected.body.version.status, 'rejected');
    assert.equal(rejected.body.version.decision_reason, rejectBody.reason);

    const rejectReplay = await http(app, {
      method: 'POST',
      url: `/v1/review/${v1Id}/decision`,
      token: ownerToken,
      headers: { 'idempotency-key': rejectKey },
      payload: rejectBody,
    });
    assert.equal(rejectReplay.status, 200, JSON.stringify(rejectReplay.body));
    assert.equal(rejectReplay.body.decision, 'reject');
    assert.equal(rejectReplay.body.version.status, 'rejected');

    const reviewRows = await sqlRows<{ count: number }>(
      'SELECT count(*)::int AS count FROM reviews WHERE draft_version_id = $1',
      [v1Id],
    );
    assert.equal(reviewRows[0]!.count, 1, 'повтор с тем же ключом не создал дубль review');

    const sameKeyOtherPayload = await http(app, {
      method: 'POST',
      url: `/v1/review/${v1Id}/decision`,
      token: ownerToken,
      headers: { 'idempotency-key': rejectKey },
      payload: { decision: 'approve' },
    });
    assert.equal(sameKeyOtherPayload.status, 409);
    assert.equal(sameKeyOtherPayload.body.error.code, 'IDEMPOTENCY_CONFLICT');

    const otherKey = await http(app, {
      method: 'POST',
      url: `/v1/review/${v1Id}/decision`,
      token: ownerToken,
      headers: { 'idempotency-key': randomUUID() },
      payload: { decision: 'approve' },
    });
    assert.equal(otherKey.status, 409);
    assert.equal(otherKey.body.error.code, 'REVIEW_CONFLICT');

    const queueAfterReject = await http(app, { method: 'GET', url: '/v1/review/queue', token: ownerToken });
    assert.ok(!queueAfterReject.body.items.some((item: any) => item.draft_version_id === v1Id));

    // ---------- музыка: загрузка, права, идемпотентность, скачивание ----------
    const wav = makeToneWav(0.5);
    const uploadKey = randomUUID();
    const upload = await httpMultipart(app, {
      url: '/v1/music-tracks',
      token: ownerToken,
      form: musicForm(wav),
      idempotencyKey: uploadKey,
    });
    assert.equal(upload.status, 201, JSON.stringify(upload.body));
    assert.equal(upload.body.status, 'active');
    const trackId = upload.body.track_id as string;

    const uploadReplay = await httpMultipart(app, {
      url: '/v1/music-tracks',
      token: ownerToken,
      form: musicForm(wav),
      idempotencyKey: uploadKey,
    });
    assert.equal(uploadReplay.status, 201);
    assert.equal(uploadReplay.body.track_id, trackId, 'повтор загрузки не создал дубль трека');

    const authorUpload = await httpMultipart(app, {
      url: '/v1/music-tracks',
      token: authorToken,
      form: musicForm(wav),
      idempotencyKey: randomUUID(),
    });
    assert.equal(authorUpload.status, 403);

    const noRightsForm = musicForm(wav);
    noRightsForm.set('rights_confirmed', 'false');
    const noRights = await httpMultipart(app, {
      url: '/v1/music-tracks',
      token: ownerToken,
      form: noRightsForm,
      idempotencyKey: randomUUID(),
    });
    assert.equal(noRights.status, 400);
    assert.equal(noRights.body.error.code, 'MUSIC_RIGHTS_REQUIRED');

    const musicMeta = await http(app, {
      method: 'GET',
      url: `/v1/music-tracks/${trackId}`,
      token: ownerToken,
    });
    assert.equal(musicMeta.status, 200);
    assert.equal(musicMeta.body.title, 'Синтетический тон S3');
    assert.equal(musicMeta.body.rights_confirmed, true);
    assert.equal(musicMeta.body.mime, 'audio/wav');
    assert.ok(!('storage_key' in musicMeta.body), 'storage_key не отдаётся наружу');

    const authorPatch = await http(app, {
      method: 'PATCH',
      url: `/v1/music-tracks/${trackId}`,
      token: authorToken,
      payload: { title: 'Нельзя' },
    });
    assert.equal(authorPatch.status, 403);

    const authorList = await http(app, { method: 'GET', url: '/v1/music-tracks', token: authorToken });
    assert.equal(authorList.status, 200);
    assert.ok(authorList.body.items.some((item: any) => item.id === trackId));

    const ownerFile = await httpRaw(app, { url: `/v1/music-tracks/${trackId}/file`, token: ownerToken });
    assert.equal(ownerFile.status, 200);
    assert.equal(ownerFile.headers['content-type'], 'audio/wav');
    assert.deepEqual(ownerFile.body, wav);
    const authorFile = await httpRaw(app, { url: `/v1/music-tracks/${trackId}/file`, token: authorToken });
    assert.equal(authorFile.status, 403);

    // ---------- rework новой версией с музыкой; старая версия неизменна ----------
    const v2Key = randomUUID();
    const rework = await http(app, {
      method: 'POST',
      url: `/v1/drafts/${draftId}/versions`,
      token: authorToken,
      headers: { 'idempotency-key': v2Key },
      payload: { music_track_id: trackId },
    });
    assert.equal(rework.status, 202, JSON.stringify(rework.body));
    assert.notEqual(rework.body.draft_version_id, v1Id);
    const v2Id = rework.body.draft_version_id as string;

    const v2 = await waitForDraftVersion(app, authorToken, draftId, 2, ['ready', 'failed']);
    assert.equal(v2.status, 'ready', `${v2.error_code}: ${v2.error_message}`);
    assert.equal(v2.music_track_id, trackId);
    assert.equal(v2.audio, true);
    assert.equal(v2.without_music.available, true);
    assert.equal(v2.with_music.available, true);
    assert.match(v2.with_music.checksum, /^[0-9a-f]{64}$/);
    assert.equal(v2.manifest.music.track_id, trackId);
    assert.equal(v2.manifest.variants.with_music, true);
    assert.equal(v2.ffprobe.with_music.hasAudio, true);
    assert.equal(v2.ffprobe.without_music.hasAudio, false);

    // Preview версии с музыкой: default = with_music; явный without_music доступен.
    const previewV2Path = `/v1/drafts/${draftId}/versions/2/preview`;
    const previewWithMusic = await preview(baseUrl, previewV2Path, authorToken);
    assert.equal(previewWithMusic.status, 200);
    assert.ok((previewWithMusic.headers.get('content-disposition') ?? '').includes('-with_music.mp4'));
    const previewWithoutMusic = await preview(
      baseUrl,
      `${previewV2Path}?variant=without_music`,
      authorToken,
    );
    assert.equal(previewWithoutMusic.status, 200);
    assert.ok((previewWithoutMusic.headers.get('content-disposition') ?? '').includes('-without_music.mp4'));
    assert.notDeepEqual(previewWithMusic.body, previewWithoutMusic.body);

    const v1AfterRework = await http(app, {
      method: 'GET',
      url: `/v1/drafts/${draftId}/versions/1`,
      token: authorToken,
    });
    assert.equal(v1AfterRework.status, 200);
    assert.equal(v1AfterRework.body.status, 'rejected');
    assert.equal(v1AfterRework.body.id, v1Id);
    assert.equal(v1AfterRework.body.without_music.checksum, v1.without_music.checksum);

    // ---------- совместимость: другой активный шаблон с новым обязательным слотом ----------
    const incompatibleTemplate = await http(app, {
      method: 'POST',
      url: '/v1/templates',
      token: ownerToken,
      payload: {
        ...activeTemplateInput({ title: 'Несовместимый шаблон S3' }),
        status: 'active',
        slots: [
          { id: 'hook_text', kind: 'text', required: true, maxChars: 80, description: 'Хук' },
          { id: 'cta', kind: 'text', required: true, maxChars: 60, description: 'CTA' },
        ],
      },
    });
    assert.equal(incompatibleTemplate.status, 201, JSON.stringify(incompatibleTemplate.body));
    const incompatibleRender = await http(app, {
      method: 'POST',
      url: `/v1/jobs/${jobId}/render`,
      token: authorToken,
      headers: { 'idempotency-key': randomUUID() },
      payload: { template_id: incompatibleTemplate.body.id },
    });
    assert.equal(incompatibleRender.status, 422);
    assert.equal(incompatibleRender.body.error.code, 'TEMPLATE_INCOMPATIBLE');
    const draftAfterIncompatible = await http(app, {
      method: 'GET',
      url: `/v1/drafts/${draftId}`,
      token: authorToken,
    });
    assert.equal(draftAfterIncompatible.status, 200);
    assert.equal(draftAfterIncompatible.body.versions.length, 2, 'несовместимый шаблон не создал версию/черновик');

    // ---------- approve v2 и экспорт ----------
    const approveKey = randomUUID();
    const approved = await http(app, {
      method: 'POST',
      url: `/v1/review/${v2Id}/decision`,
      token: ownerToken,
      headers: { 'idempotency-key': approveKey },
      payload: { decision: 'approve' },
    });
    assert.equal(approved.status, 200, JSON.stringify(approved.body));
    assert.equal(approved.body.decision, 'approve');
    assert.equal(approved.body.version.status, 'approved');
    assert.equal(approved.body.version.decision, 'approve');

    const exportKey = randomUUID();
    const exported = await http(app, {
      method: 'POST',
      url: `/v1/drafts/${draftId}/versions/2/export`,
      token: authorToken,
      headers: { 'idempotency-key': exportKey },
      payload: {},
    });
    assert.equal(exported.status, 200, JSON.stringify(exported.body));
    assert.equal(exported.body.variants.length, 2);
    const variants = new Set(exported.body.variants.map((item: any) => item.variant));
    assert.deepEqual([...variants].sort(), ['with_music', 'without_music']);

    const exportReplay = await http(app, {
      method: 'POST',
      url: `/v1/drafts/${draftId}/versions/2/export`,
      token: authorToken,
      headers: { 'idempotency-key': exportKey },
      payload: {},
    });
    assert.equal(exportReplay.status, 200);
    assert.deepEqual(
      exportReplay.body.variants.map((item: any) => item.export_id).sort(),
      exported.body.variants.map((item: any) => item.export_id).sort(),
      'повтор экспорта не создал дубли',
    );

    const exportRows = await sqlRows<{ count: number }>(
      'SELECT count(*)::int AS count FROM exports WHERE draft_version_id = $1',
      [v2Id],
    );
    assert.equal(exportRows[0]!.count, 2);

    for (const variant of exported.body.variants as Array<{ export_id: string; variant: string; checksum: string }>) {
      const file = await httpRaw(app, {
        url: `/v1/exports/${variant.export_id}/file?variant=${variant.variant}`,
        token: authorToken,
      });
      assert.equal(file.status, 200);
      assert.equal(file.headers['content-type'], 'video/mp4');
      assert.ok(file.body.length > 0, 'экспорт скачан непустым файлом');
      assert.ok(file.headers['content-disposition']?.includes('attachment'));
    }

    const exportOnlyWithout = await http(app, {
      method: 'POST',
      url: `/v1/drafts/${draftId}/versions/2/export`,
      token: authorToken,
      headers: { 'idempotency-key': randomUUID() },
      payload: { variant: 'without_music' },
    });
    assert.equal(exportOnlyWithout.status, 200);
    assert.equal(exportOnlyWithout.body.variants.length, 1);
    assert.equal(exportOnlyWithout.body.variants[0].variant, 'without_music');

    // ---------- preview: author только своего черновика; owner — любого в профиле ----------
    await sqlRows('UPDATE drafts SET created_by = $1 WHERE id = $2', [ownerUserId, draftId]);
    const foreignPreview = await preview(baseUrl, previewV2Path, authorToken);
    assert.equal(foreignPreview.status, 404, 'author не видит preview чужого черновика');
    const ownerForeignPreview = await preview(baseUrl, previewV2Path, ownerToken);
    assert.equal(ownerForeignPreview.status, 200, 'owner-ревьюер видит preview черновика профиля');

    // ---------- archived не выбирается для новых job, история сохраняется ----------
    const archived = await http(app, {
      method: 'PATCH',
      url: `/v1/templates/${templateId}`,
      token: ownerToken,
      payload: { status: 'archived' },
    });
    assert.equal(archived.status, 200);
    assert.equal(archived.body.status, 'archived');
    const authorAfterArchive = await http(app, { method: 'GET', url: '/v1/templates', token: authorToken });
    assert.ok(!authorAfterArchive.body.items.some((item: any) => item.id === templateId));
    const archivedList = await http(app, {
      method: 'GET',
      url: '/v1/templates?status=archived',
      token: ownerToken,
    });
    assert.equal(archivedList.status, 200);
    assert.ok(archivedList.body.items.some((item: any) => item.id === templateId));
    const versionsAfterArchive = await http(app, {
      method: 'GET',
      url: `/v1/templates/${templateId}/versions`,
      token: ownerToken,
    });
    assert.equal(versionsAfterArchive.status, 200);
    assert.equal(versionsAfterArchive.body.items.length, 2);

    // S3.5 Q-S35-1=B: archived-шаблон нельзя выбрать для нового job — явный код.
    const archivedJob = await createJob(app, authorToken, templateId, randomUUID());
    assert.equal(archivedJob.status, 422);
    assert.equal(archivedJob.body.error.code, 'TEMPLATE_INCOMPATIBLE');
  },
);
