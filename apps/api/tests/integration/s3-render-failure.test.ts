import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { randomUUID } from 'node:crypto';
import {
  completeScriptFlow,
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
import { waitForDraftVersion } from '../support/media-fixtures';
import { quoteCardPayload } from '../support/s35-fixtures';
import { sqlRows } from '../support/rag-fixtures';
import { RenderService } from '../../src/media/render.service';

const skip = !hasDatabase;

test(
  'S3 render reliability: ошибка Remotion/бандла → retry с лимитом → failed (не вечный processing), sweep lease, cleanup',
  { skip },
  async (t) => {
    await resetDatabase();
    const previous = {
      FFMPEG_PATH: process.env.FFMPEG_PATH,
      RENDER_MAX_ATTEMPTS: process.env.RENDER_MAX_ATTEMPTS,
      RENDER_SWEEP_INTERVAL_MS: process.env.RENDER_SWEEP_INTERVAL_MS,
      EMBEDDING_RETRY_BASE_MS: process.env.EMBEDDING_RETRY_BASE_MS,
    };
    const runtime = await createRuntime({
      FFMPEG_PATH: 'definitely-not-a-real-ffmpeg-binary',
      RENDER_MAX_ATTEMPTS: '2',
      RENDER_SWEEP_INTERVAL_MS: '600000',
      EMBEDDING_RETRY_BASE_MS: '10',
    });
    t.after(async () => {
      await runtime.close();
      for (const [key, value] of Object.entries(previous)) {
        if (value === undefined) delete process.env[key];
        else process.env[key] = value;
      }
    });
    const app = runtime.app;
    const ownerToken = await login(app, TEST_OWNER);
    const authorToken = await login(app, TEST_AUTHOR);

    const template = await http(app, {
      method: 'POST',
      url: '/v1/templates',
      token: ownerToken,
      payload: quoteCardPayload({ status: 'active' }),
    });
    assert.equal(template.status, 201, JSON.stringify(template.body));
    const templateId = template.body.id as string;

    const created = await createLegacyJob(app, authorToken, templateId, randomUUID());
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
      payload: {},
    });
    assert.equal(render.status, 202, JSON.stringify(render.body));
    const draftId = render.body.draft_id as string;
    const versionId = render.body.draft_version_id as string;

    const failed = await waitForDraftVersion(app, authorToken, draftId, 1, ['failed'], 30_000);
    assert.equal(failed.status, 'failed');
    assert.equal(failed.error_code, 'RENDER_FAILED');
    assert.match(failed.error_message ?? '', /remotion|bundle/i);
    assert.equal(failed.without_music.available, false);
    assert.equal(failed.with_music.available, false);
    assert.equal(failed.without_music.checksum, null);

    // Preview недоступен для failed-версии и не маскируется под готовый файл.
    const previewNotReady = await http(app, {
      method: 'GET',
      url: `/v1/drafts/${draftId}/versions/1/preview`,
      token: authorToken,
    });
    assert.equal(previewNotReady.status, 409);
    assert.equal(previewNotReady.body.error.code, 'DRAFT_NOT_READY');

    const runs = await sqlRows<{ status: string; attempt: number }>(
      'SELECT status, attempt FROM render_runs WHERE draft_version_id = $1',
      [versionId],
    );
    assert.equal(runs.length, 1);
    assert.equal(runs[0]!.status, 'failed');
    assert.equal(runs[0]!.attempt, 2, 'retry с лимитом RENDER_MAX_ATTEMPTS');
    const active = await sqlRows<{ count: number }>(
      `SELECT count(*)::int AS count FROM render_runs WHERE status IN ('queued','retrying','running')`,
    );
    assert.equal(active[0]!.count, 0, 'ошибка не оставляет вечный processing');

    const tmpRoot = process.env.RENDER_TMP_DIR ?? '';
    if (tmpRoot && fs.existsSync(tmpRoot)) {
      const leftovers = fs.readdirSync(tmpRoot).filter((name) => name.startsWith('render-'));
      assert.deepEqual(leftovers, [], 'временные файлы рендера очищены');
    }

    // Имитация падения worker: running с истёкшим lease и attempt=0 → sweep
    // возвращает в очередь и рендер снова ограниченно ретраится (не висит).
    await sqlRows(`UPDATE draft_versions SET status = 'rendering' WHERE id = $1`, [versionId]);
    await sqlRows(
      `UPDATE render_runs
          SET status = 'running', attempt = 0, worker_id = 'dead-worker',
              lease_expires_at = now() - interval '1 hour'
        WHERE draft_version_id = $1`,
      [versionId],
    );
    const renderService = app.get(RenderService);
    const recovered = await renderService.sweepStaleRuns();
    assert.ok(recovered >= 1, 'sweep нашёл зависший running с истёкшим lease');
    const afterSweep = await waitForDraftVersion(app, authorToken, draftId, 1, ['failed'], 30_000);
    assert.equal(afterSweep.status, 'failed');
    assert.equal(afterSweep.error_code, 'RENDER_FAILED');
    const runsAfterSweep = await sqlRows<{ status: string; attempt: number }>(
      'SELECT status, attempt FROM render_runs WHERE draft_version_id = $1',
      [versionId],
    );
    assert.equal(runsAfterSweep[0]!.status, 'failed');
    assert.equal(runsAfterSweep[0]!.attempt, 2);

    // Исчерпан лимит попыток на зависшем running: sweep сразу переводит в failed.
    await sqlRows(`UPDATE draft_versions SET status = 'rendering' WHERE id = $1`, [versionId]);
    await sqlRows(
      `UPDATE render_runs
          SET status = 'running', attempt = 2, lease_expires_at = now() - interval '1 hour'
        WHERE draft_version_id = $1`,
      [versionId],
    );
    const recoveredExhausted = await renderService.sweepStaleRuns();
    assert.equal(recoveredExhausted, 0);
    const afterExhausted = await sqlRows<{ status: string; error_code: string | null }>(
      'SELECT status, error_code FROM draft_versions WHERE id = $1',
      [versionId],
    );
    assert.equal(afterExhausted[0]!.status, 'failed');
    assert.equal(afterExhausted[0]!.error_code, 'RENDER_TIMEOUT');

    const finalActive = await sqlRows<{ count: number }>(
      `SELECT count(*)::int AS count FROM render_runs WHERE status IN ('queued','retrying','running')`,
    );
    assert.equal(finalActive[0]!.count, 0);

    if (tmpRoot && fs.existsSync(tmpRoot)) {
      const leftovers = fs.readdirSync(tmpRoot).filter((name) => name.startsWith('render-'));
      assert.deepEqual(leftovers, [], 'временные файлы рендера очищены и после sweep');
    }
  },
);
