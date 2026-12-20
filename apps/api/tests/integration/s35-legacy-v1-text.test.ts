import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { CONTENT_AREA } from '@reels/contracts';
import {
  activeTemplateInput,
  hasMediaBinaries,
  waitForDraftVersion,
} from '../support/media-fixtures';
import {
  completeScriptFlow,
  createJob,
  createRuntime,
  hasDatabase,
  http,
  httpRaw,
  login,
  resetDatabase,
  TEST_AUTHOR,
  TEST_OWNER,
  waitForJob,
} from '../support/harness';
import { sqlRows } from '../support/rag-fixtures';
import { RenderService } from '../../src/media/render.service';

const skip = !hasDatabase || !hasMediaBinaries();

/**
 * S35-01 / B35-01: уже созданная v1-версия рендерится ffmpeg-путём с
 * переносом по пиксельной ширине, safe zones design-code.v1 и без обрезки.
 */
test(
  'S35-01 legacy v1: длинный текст рендерится ffmpeg без выхода за safe zones; старый манифест не переписан; невместимый текст → failed TEXT_OVERFLOW',
  { skip },
  async (t) => {
    await resetDatabase();
    const previous = {
      RENDER_MAX_ATTEMPTS: process.env.RENDER_MAX_ATTEMPTS,
      RENDER_SWEEP_INTERVAL_MS: process.env.RENDER_SWEEP_INTERVAL_MS,
    };
    const runtime = await createRuntime({
      RENDER_MAX_ATTEMPTS: '1',
      RENDER_SWEEP_INTERVAL_MS: '600000',
    });
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'reels-s35-legacy-v1-'));
    t.after(async () => {
      await runtime.close();
      fs.rmSync(dir, { recursive: true, force: true });
      for (const [key, value] of Object.entries(previous)) {
        if (value === undefined) delete process.env[key];
        else process.env[key] = value;
      }
    });
    const app = runtime.app;
    const ownerToken = await login(app, TEST_OWNER);
    const authorToken = await login(app, TEST_AUTHOR);

    // Длинный слот: fake-LLM детерминированно пишет «Текст слота <id>».
    // 60 кириллических букв без пробелов — перенос длинного слова по символам.
    const longSlotId = 'а'.repeat(60);
    const template = await http(app, {
      method: 'POST',
      url: '/v1/templates',
      token: ownerToken,
      payload: {
        ...activeTemplateInput(),
        title: 'Legacy v1: длинный текст',
        category: 'quote',
        slots: [{ id: longSlotId, kind: 'text', required: true, maxChars: 200, description: 'Длинный слот' }],
        status: 'active',
      },
    });
    assert.equal(template.status, 201, JSON.stringify(template.body));
    const templateId = template.body.id as string;

    const created = await createJob(app, authorToken, templateId, randomUUID());
    assert.equal(created.status, 202, JSON.stringify(created.body));
    const jobId = created.body.job_id as string;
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

    const render = await http(app, {
      method: 'POST',
      url: `/v1/jobs/${jobId}/render`,
      token: authorToken,
      headers: { 'idempotency-key': randomUUID() },
      payload: { music_track_id: null },
    });
    assert.equal(render.status, 202, JSON.stringify(render.body));
    const draftId = render.body.draft_id as string;
    const versionId = render.body.draft_version_id as string;

    const version = await waitForDraftVersion(app, authorToken, draftId, 1, ['ready', 'failed'], 60_000);
    assert.equal(version.status, 'ready', `${version.error_code}: ${version.error_message}`);
    const manifest = version.manifest as any;
    assert.equal(manifest.schema_version, 'render-manifest.v1');
    assert.equal(manifest.template.category, 'quote');
    const longWord = 'а'.repeat(60);
    assert.ok(String(manifest.scenes[0].text).includes(longWord), 'длинный текст из v1-манифеста должен быть отрендерен');
    assert.equal('layout' in manifest.scenes[0], false, 'v1-схема не переписывается layout-полем');
    assert.equal(version.without_music.available, true);
    const originalChecksum = manifest.checksum as string;

    // Старый v1-манифест после рендера не переписан.
    const afterRender = await http(app, {
      method: 'GET',
      url: `/v1/drafts/${draftId}/versions/1`,
      token: authorToken,
    });
    assert.equal(afterRender.status, 200);
    assert.equal(afterRender.body.manifest.checksum, originalChecksum);
    assert.deepEqual(afterRender.body.manifest, manifest);

    // Реальный кадр из приватного S3 через preview: вне контентной области
    // (safe zones 60/250/350) не должно быть светлых пикселей текста.
    const preview = await httpRaw(app, {
      url: `/v1/drafts/${draftId}/versions/1/preview`,
      token: authorToken,
    });
    assert.equal(preview.status, 200, JSON.stringify(preview.headers));
    assert.equal(preview.headers['content-type'], 'video/mp4');
    const videoFile = path.join(dir, 'preview.mp4');
    fs.writeFileSync(videoFile, preview.body);
    const frameFile = path.join(dir, 'frame-0.rgb');
    const ffmpeg = process.env.FFMPEG_PATH || 'ffmpeg';
    const extracted = spawnSync(
      ffmpeg,
      ['-v', 'error', '-i', videoFile, '-frames:v', '1', '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-y', frameFile],
      { stdio: 'ignore', windowsHide: true },
    );
    assert.equal(extracted.status, 0, 'ffmpeg должен извлечь кадр из готового v1-видео');
    const pixels = fs.readFileSync(frameFile);
    const width = 1080;
    const height = 1920;
    assert.equal(pixels.length, width * height * 3);
    const right = CONTENT_AREA.x + CONTENT_AREA.width;
    const bottom = CONTENT_AREA.y + CONTENT_AREA.height;
    let brightOutsideContent = 0;
    let brightInsideContent = 0;
    for (let y = 0; y < height; y += 1) {
      for (let x = 0; x < width; x += 1) {
        const offset = (y * width + x) * 3;
        const r = pixels[offset] ?? 0;
        const g = pixels[offset + 1] ?? 0;
        const b = pixels[offset + 2] ?? 0;
        if (r <= 100 || g <= 100 || b <= 100) continue;
        const inside =
          x >= CONTENT_AREA.x && x < right && y >= CONTENT_AREA.y && y < bottom;
        if (inside) brightInsideContent += 1;
        else brightOutsideContent += 1;
      }
    }
    assert.equal(brightOutsideContent, 0, 'текст/подложка не должны выходить за safe zones/кадр');
    assert.ok(brightInsideContent > 50, 'текст должен быть реально отрисован в кадре');

    // Ранее созданный v1-манифест с невместимым текстом: worker обязан
    // завершиться failed/TEXT_OVERFLOW, а не обрезать текст и стать ready.
    const overflowManifest = JSON.parse(JSON.stringify(manifest));
    overflowManifest.scenes[0].text = `${manifest.scenes[0].text} ${'щ'.repeat(400)}`;
    const overflowTraceId = randomUUID();
    await sqlRows(
      `UPDATE draft_versions
          SET manifest = $2::jsonb, status = 'pending', error_code = NULL, error_message = NULL,
              without_music_storage_key = NULL, with_music_storage_key = NULL, checksums = '{}'::jsonb
        WHERE id = $1`,
      [versionId, JSON.stringify(overflowManifest)],
    );
    await sqlRows(
      `INSERT INTO render_runs (job_id, draft_version_id, trace_id, status, attempt)
       VALUES ($1, $2, $3, 'queued', 0)`,
      [jobId, versionId, overflowTraceId],
    );
    const renderService = app.get(RenderService);
    await renderService.processQueueTask({ draftVersionId: versionId, traceId: overflowTraceId });
    const failed = await http(app, {
      method: 'GET',
      url: `/v1/drafts/${draftId}/versions/1`,
      token: authorToken,
    });
    assert.equal(failed.status, 200);
    assert.equal(failed.body.status, 'failed');
    assert.equal(failed.body.error_code, 'TEXT_OVERFLOW');
    assert.match(String(failed.body.error_message), /не помещается/);
    assert.equal(failed.body.without_music.available, false);
    // Старый манифест читается и не был обрезан/переписан рендером.
    assert.equal(failed.body.manifest.scenes[0].text, overflowManifest.scenes[0].text);
  },
);
