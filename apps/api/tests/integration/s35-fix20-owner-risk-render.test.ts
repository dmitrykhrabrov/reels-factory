import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import {
  completeScriptFlow,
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
import { hasMediaBinaries, waitForDraftVersion } from '../support/media-fixtures';
import {
  generateImage,
  makeTempMediaDir,
  memeCaptionPayload,
  templateMediaForm,
  type MediaAssetRef,
} from '../support/s35-fixtures';
import { RenderService } from '../../src/media/render.service';
import type { RemotionRendererPort, RemotionRenderInput } from '../../src/media/render-engine.port';

const skip = !hasDatabase || !hasMediaBinaries();

/**
 * F-20/F-11 v1.5: owner_risk — общее исключение из проверок прав. Ассет без
 * rights_confirmed, но с owner_risk (флаг/основание/кто/когда) проходит render-путь.
 * Это регрессия бага: version-gate пропускал owner_risk, а render падал
 * TEMPLATE_MEDIA_RIGHTS_REQUIRED. Рендерер — stub (как в s35-remotion-pipeline),
 * чтобы тест проверял именно render-проверку медиа, без Chrome.
 */
test(
  'S3.5 fix-20: owner_risk ассет проходит render-путь (rights_confirmed остаётся false)',
  { skip },
  async (t) => {
    await resetDatabase();
    const runtime = await createRuntime();
    t.after(() => runtime.close());
    const app = runtime.app;
    const ownerToken = await login(app, TEST_OWNER);
    const authorToken = await login(app, TEST_AUTHOR);
    const dir = makeTempMediaDir('reels-s35-fix20-');
    t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
    const imagePath = path.join(dir, 'meme.png');
    assert.equal(generateImage(imagePath, 64, 64), true);
    const image = fs.readFileSync(imagePath);

    // Ассет без подтверждённых прав: использование разрешает только owner_risk.
    const uploaded = await httpMultipart(app, {
      url: '/v1/template-media',
      token: ownerToken,
      form: templateMediaForm({
        buffer: image,
        filename: 'meme.png',
        mime: 'image/png',
        kind: 'meme',
        rights: 'Apache-2.0 (dataset); права отдельных изображений не подтверждены',
        rightsBasis: 'F-20 regression: права не подтверждены',
        rightsConfirmed: false,
      }),
      idempotencyKey: randomUUID(),
    });
    assert.equal(uploaded.status, 201, JSON.stringify(uploaded.body));
    const mediaId = uploaded.body.id as string;
    const assetRef: MediaAssetRef = { id: mediaId, checksum: uploaded.body.checksum as string };
    const initialMeta = await http(app, { method: 'GET', url: `/v1/template-media/${mediaId}`, token: ownerToken });
    assert.equal(initialMeta.status, 200);
    assert.equal(initialMeta.body.rights_confirmed, false);
    assert.equal(initialMeta.body.owner_risk, false);

    const setRisk = await http(app, {
      method: 'PATCH',
      url: `/v1/template-media/${mediaId}`,
      token: ownerToken,
      payload: {
        owner_risk: true,
        owner_risk_basis: 'F-11/v1.5: owner_risk — общее исключение, регрессия F-20',
      },
    });
    assert.equal(setRisk.status, 200, JSON.stringify(setRisk.body));
    assert.equal(setRisk.body.owner_risk, true);
    assert.equal(setRisk.body.rights_confirmed, false, 'owner_risk не выставляет rights_confirmed=true');
    assert.ok(setRisk.body.owner_risk_basis.length > 0);
    assert.ok(setRisk.body.owner_risk_by);
    assert.ok(setRisk.body.owner_risk_at);

    const created = await http(app, {
      method: 'POST',
      url: '/v1/templates',
      token: ownerToken,
      payload: memeCaptionPayload(assetRef, { status: 'active' }),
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
    const done = await completeScriptFlow(app, authorToken, jobId);
    assert.equal(done.status, 'succeeded', JSON.stringify(done.error ?? null));

    const workerRender = runtime.workerApp.get(RenderService);
    const holder = workerRender as unknown as { remotion: RemotionRendererPort };
    const original = holder.remotion;
    const calls: RemotionRenderInput[] = [];
    holder.remotion = {
      engine: 'remotion',
      async render(input) {
        calls.push(input);
        const { manifest } = input;
        assert.equal(manifest.schema_version, 'render-manifest.v2');
        assert.equal(manifest.composition_type, 'meme_caption');
        assert.equal(input.media.length, 1);
        assert.equal(input.media[0]!.asset_id, mediaId);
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
    assert.equal(
      version.status,
      'ready',
      `render не должен падать TEMPLATE_MEDIA_RIGHTS_REQUIRED: ${version.error_code ?? ''} ${version.error_message ?? ''}`,
    );
    assert.equal(version.manifest.scenes[0].media[0].asset_id, mediaId);
    assert.equal(calls.length, 1, 'порт Remotion вызван один раз');

    // owner_risk остаётся исключением: права не подменяются.
    const after = await http(app, { method: 'GET', url: `/v1/template-media/${mediaId}`, token: ownerToken });
    assert.equal(after.status, 200);
    assert.equal(after.body.rights_confirmed, false);
    assert.equal(after.body.owner_risk, true);
  },
);
