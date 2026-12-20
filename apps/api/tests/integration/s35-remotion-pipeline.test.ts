import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import {
  completeScriptFlow,
  createLegacyJob,
  createRuntime,
  hasDatabase,
  http,
  httpMultipart,
  httpRaw,
  login,
  resetDatabase,
  TEST_AUTHOR,
  TEST_OWNER,
  waitForJob,
} from '../support/harness';
import { hasMediaBinaries, makeToneWav, waitForDraftVersion } from '../support/media-fixtures';
import {
  generateImage,
  makeTempMediaDir,
  photoSlideshowPayload,
  templateMediaForm,
  type MediaAssetRef,
} from '../support/s35-fixtures';
import { RenderService } from '../../src/media/render.service';
import type { RemotionRendererPort, RemotionRenderInput } from '../../src/media/render-engine.port';

const skip = !hasDatabase || !hasMediaBinaries();

function musicForm(wav: Buffer): FormData {
  const form = new FormData();
  form.append('file', new Blob([new Uint8Array(wav)], { type: 'audio/wav' }), 'tone.wav');
  form.append('title', 'Синтетический тон S3.5');
  form.append('artist', 'Тестовый владелец');
  form.append('mood', 'calm');
  form.append('rights', 'own');
  form.append('rights_basis', 'Собственный синтетический тон для теста');
  form.append('rights_confirmed', 'true');
  return form;
}

async function uploadPhoto(
  app: Awaited<ReturnType<typeof createRuntime>>['app'],
  ownerToken: string,
  image: Buffer,
): Promise<MediaAssetRef> {
  const response = await httpMultipart(app, {
    url: '/v1/template-media',
    token: ownerToken,
    form: templateMediaForm({
      buffer: image,
      filename: 'photo.png',
      mime: 'image/png',
      kind: 'photo',
    }),
    idempotencyKey: randomUUID(),
  });
  assert.equal(response.status, 201, JSON.stringify(response.body));
  return { id: response.body.id as string, checksum: response.body.checksum as string };
}

/**
 * S3.5: v2-пайплайн worker-а (S3-медиа с проверкой checksum → порт Remotion →
 * ffprobe → S3 → draft ready → preview inline). Рендерер здесь — тестовый stub
 * (ffmpeg-заглушка только для проверки интеграции пайплайна); это НЕ доказательство
 * Remotion-рендера: настоящее доказательство — packages/remotion test:render.
 */
test(
  'S3.5 v2 pipeline: медиа из S3/checksum, порт Remotion, ffprobe, ready, preview inline',
  { skip },
  async (t) => {
    await resetDatabase();
    const runtime = await createRuntime();
    t.after(() => runtime.close());
    const app = runtime.app;
    const ownerToken = await login(app, TEST_OWNER);
    const authorToken = await login(app, TEST_AUTHOR);
    const dir = makeTempMediaDir('reels-s35-pipeline-');
    t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
    const imagePath = path.join(dir, 'asset.png');
    assert.equal(generateImage(imagePath, 64, 64), true);
    const image = fs.readFileSync(imagePath);
    const photos = [await uploadPhoto(app, ownerToken, image), await uploadPhoto(app, ownerToken, image), await uploadPhoto(app, ownerToken, image)];

    const created = await http(app, {
      method: 'POST',
      url: '/v1/templates',
      token: ownerToken,
      payload: photoSlideshowPayload(photos, { status: 'active' }),
    });
    assert.equal(created.status, 201, JSON.stringify(created.body));
    const templateId = created.body.id as string;

    const jobResponse = await createLegacyJob(app, authorToken, templateId, randomUUID());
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
    await completeScriptFlow(app, authorToken, jobId);

    const workerRender = runtime.workerApp.get(RenderService);
    const holder = workerRender as unknown as { remotion: RemotionRendererPort };
    const original = holder.remotion;
    const calls: RemotionRenderInput[] = [];
    holder.remotion = {
      engine: 'remotion',
      async render(input) {
        calls.push(input);
        const { manifest } = input;
        assert.equal(manifest.engine, 'remotion');
        assert.equal(manifest.composition_type, 'photo_slideshow');
        assert.equal(manifest.schema_version, 'render-manifest.v2');
        assert.equal(manifest.scenes.length, 4);
        assert.equal(input.media.length, 3);
        assert.ok(input.timeout_ms > 0);
        for (const media of input.media) {
          assert.ok(path.isAbsolute(media.file_path), 'worker обязан передать локальный файл');
          assert.ok(fs.existsSync(media.file_path), 'локальный медиа-файл существует');
          assert.equal(
            createHash('sha256').update(fs.readFileSync(media.file_path)).digest('hex'),
            media.checksum,
            'checksum локального медиа должен совпадать с ассетом',
          );
        }
        const duration = manifest.scenes.reduce((sum, scene) => sum + scene.duration_sec, 0);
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
      holder.remotion = original;
    });

    const render = await http(app, {
      method: 'POST',
      url: `/v1/jobs/${jobId}/render`,
      token: authorToken,
      headers: { 'idempotency-key': randomUUID() },
      payload: { music_track_id: null },
    });
    assert.equal(render.status, 202, JSON.stringify(render.body));
    const draftId = render.body.draft_id as string;
    const version = await waitForDraftVersion(app, authorToken, draftId, 1, ['ready', 'failed'], 60_000);
    assert.equal(version.status, 'ready', `${version.error_code ?? ''}: ${version.error_message ?? ''}`);
    assert.equal(version.manifest.schema_version, 'render-manifest.v2');
    assert.equal(version.manifest.engine, 'remotion');
    assert.equal(version.manifest.composition_type, 'photo_slideshow');
    assert.equal(version.width, 1080);
    assert.equal(version.height, 1920);
    assert.equal(version.without_music.available, true);
    assert.equal(version.with_music.available, false);
    assert.equal(version.audio, false);
    assert.ok(Math.abs(Number(version.duration_sec) - 4) <= 0.5);
    assert.match(String(version.without_music.checksum), /^[0-9a-f]{64}$/);
    assert.equal(calls.length, 1, 'порт Remotion вызван один раз');

    const preview = await httpRaw(app, { url: `/v1/drafts/${draftId}/versions/1/preview`, token: authorToken });
    assert.equal(preview.status, 200);
    assert.match(String(preview.headers['content-type']), /video\/mp4/);
    assert.match(String(preview.headers['content-disposition']), /inline/i);
    assert.ok(preview.body.length > 1000);

    // with_music: v2-манифест + существующий ffmpeg-мукс S3; without_music без аудио.
    const uploadMusic = await httpMultipart(app, {
      url: '/v1/music-tracks',
      token: ownerToken,
      form: musicForm(makeToneWav(0.5)),
      idempotencyKey: randomUUID(),
    });
    assert.equal(uploadMusic.status, 201, JSON.stringify(uploadMusic.body));
    const trackId = uploadMusic.body.track_id as string;
    const rework = await http(app, {
      method: 'POST',
      url: `/v1/drafts/${draftId}/versions`,
      token: authorToken,
      headers: { 'idempotency-key': randomUUID() },
      payload: { music_track_id: trackId },
    });
    assert.equal(rework.status, 202, JSON.stringify(rework.body));
    const musicVersion = await waitForDraftVersion(app, authorToken, draftId, 2, ['ready', 'failed'], 60_000);
    assert.equal(musicVersion.status, 'ready', `${musicVersion.error_code ?? ''}: ${musicVersion.error_message ?? ''}`);
    assert.equal(musicVersion.manifest.schema_version, 'render-manifest.v2');
    assert.equal(musicVersion.manifest.music.track_id, trackId);
    assert.equal(musicVersion.with_music.available, true);
    assert.equal(musicVersion.audio, true);
    assert.equal(musicVersion.ffprobe.with_music.hasAudio, true);
    assert.equal(musicVersion.ffprobe.without_music.hasAudio, false);
    assert.equal(calls.length, 2, 'порт Remotion вызван по разу на версию');
    const previewMusic = await httpRaw(app, { url: `/v1/drafts/${draftId}/versions/2/preview`, token: authorToken });
    assert.equal(previewMusic.status, 200);
    assert.match(String(previewMusic.headers['content-disposition']), /with_music/);

    // Новый путь S3.5 (D-15): preview read-only до approve, approve owner,
    // экспорт/скачивание только после approve; S3-функции сохранены.
    const approved = await http(app, {
      method: 'POST',
      url: `/v1/review/${musicVersion.id}/decision`,
      token: ownerToken,
      headers: { 'idempotency-key': randomUUID() },
      payload: { decision: 'approve' },
    });
    assert.equal(approved.status, 200, JSON.stringify(approved.body));
    assert.equal(approved.body.decision, 'approve');
    assert.equal(approved.body.version.status, 'approved');
    const exported = await http(app, {
      method: 'POST',
      url: `/v1/drafts/${draftId}/versions/2/export`,
      token: authorToken,
      headers: { 'idempotency-key': randomUUID() },
      payload: {},
    });
    assert.equal(exported.status, 200, JSON.stringify(exported.body));
    assert.equal(exported.body.variants.length, 2);
    const exportedFile = await httpRaw(app, {
      url: `/v1/exports/${exported.body.export_id}/file`,
      token: authorToken,
    });
    assert.equal(exportedFile.status, 200);
    assert.match(String(exportedFile.headers['content-type']), /video\/mp4/);
    assert.ok(exportedFile.body.length > 1000);
  },
);
