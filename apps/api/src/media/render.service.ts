import { Inject, Injectable } from '@nestjs/common';
import { spawn } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { and, eq, inArray, isNull, lt, or, sql } from 'drizzle-orm';
import { AppConfigService } from '../config';
import { DatabaseService } from '../database/database.service';
import {
  draftVersions,
  drafts,
  musicTracks,
  renderRuns,
  type DraftRow,
  type DraftVersionRow,
  type RenderRunRow,
} from '../database/schema';
import { createLogger } from '../observability/logger';
import { OBJECT_STORAGE, type ObjectStorage } from '../storage/object-storage.port';
import { QueueService } from '../queue/queue.service';
import { assertManifestSafe, manifestTotalDurationSec, validateProbedOutput, type RenderManifest } from './render-manifest';
import { FfprobeUnavailableError, MediaProbeError, probeMedia } from './media-probe';

class RenderFailure extends Error {
  constructor(
    readonly code: 'RENDER_FAILED' | 'RENDER_TIMEOUT',
    message: string,
  ) {
    super(message);
    this.name = 'RenderFailure';
  }
}

function sha256File(filePath: string): string {
  return createHash('sha256').update(fs.readFileSync(filePath)).digest('hex');
}

function escapeFilterValue(value: string): string {
  return value.replace(/\\/g, '/').replace(/:/g, '\\:').replace(/'/g, "\\'");
}

function runFfmpeg(
  ffmpegPath: string,
  args: string[],
  timeoutMs: number,
): Promise<void> {
  return new Promise((resolve, reject) => {
    let child: ReturnType<typeof spawn>;
    try {
      // Без pipe-каналов: вывод ffmpeg не нужен, важны код выхода и таймаут.
      child = spawn(ffmpegPath, args, { stdio: 'ignore', windowsHide: true });
    } catch {
      reject(new RenderFailure('RENDER_FAILED', 'ffmpeg не найден в окружении worker'));
      return;
    }
    let settled = false;
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      try {
        child.kill('SIGKILL');
      } catch {
        // ignore kill errors
      }
      reject(new RenderFailure('RENDER_TIMEOUT', 'ffmpeg превысил таймаут рендера'));
    }, Math.max(1000, timeoutMs));
    timer.unref?.();
    child.on('error', (error) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      const code = (error as NodeJS.ErrnoException).code;
      if (code === 'ENOENT') {
        reject(new RenderFailure('RENDER_FAILED', 'ffmpeg не найден в окружении worker'));
        return;
      }
      reject(new RenderFailure('RENDER_FAILED', 'ffmpeg не смог собрать видео'));
    });
    child.on('exit', (code, signal) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (signal) {
        reject(new RenderFailure('RENDER_TIMEOUT', 'ffmpeg превысил таймаут рендера'));
        return;
      }
      if (code === 0) {
        resolve();
        return;
      }
      reject(new RenderFailure('RENDER_FAILED', 'ffmpeg не смог собрать видео'));
    });
  });
}

function findFontFile(explicit: string | undefined): string | null {
  const candidates = [
    explicit,
    '/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf',
    '/usr/share/fonts/dejavu/DejaVuSans.ttf',
    '/usr/share/fonts/truetype/liberation/LiberationSans-Regular.ttf',
    'C:/Windows/Fonts/arial.ttf',
    'C:/Windows/Fonts/DejaVuSans.ttf',
  ].filter((v): v is string => typeof v === 'string' && v.length > 0);
  for (const candidate of candidates) {
    try {
      if (fs.existsSync(candidate) && fs.statSync(candidate).isFile()) return candidate;
    } catch {
      // ignore inaccessible font candidate
    }
  }
  return null;
}

/**
 * S3 рендер-контур: RenderManifest → локальный ffmpeg/ffprobe, один рендер
 * одновременно, lease/heartbeat/sweep, retry с лимитом, очистка временных файлов,
 * приватный S3. Без платного генеративного видео/TTS.
 */
@Injectable()
export class RenderService {
  private readonly log = createLogger('render');
  private busy = false;

  constructor(
    private readonly config: AppConfigService,
    private readonly database: DatabaseService,
    private readonly queue: QueueService,
    @Inject(OBJECT_STORAGE) private readonly storage: ObjectStorage,
  ) {}

  /** Точка входа pg-boss очереди reels-render. */
  async processQueueTask(task: { draftVersionId: string; traceId: string }): Promise<void> {
    if (this.busy) {
      // Один рендер одновременно; задача останется в очереди/sweep.
      return;
    }
    this.busy = true;
    try {
      await this.processAttempt(task.draftVersionId, task.traceId);
    } finally {
      this.busy = false;
    }
  }

  private async processAttempt(draftVersionId: string, traceId: string): Promise<void> {
    const c = this.config.get();
    const versionRows = await this.database.db
      .select()
      .from(draftVersions)
      .where(eq(draftVersions.id, draftVersionId))
      .limit(1);
    const version = versionRows[0];
    if (!version) return;
    if (version.status === 'ready' || version.status === 'approved' || version.status === 'rejected') return;
    const draftRows = await this.database.db.select().from(drafts).where(eq(drafts.id, version.draftId)).limit(1);
    const draft = draftRows[0];
    if (!draft) return;
    const runs = await this.database.db
      .select()
      .from(renderRuns)
      .where(eq(renderRuns.draftVersionId, draftVersionId))
      .orderBy(sql`${renderRuns.createdAt} desc`)
      .limit(1);
    let run = runs[0];
    if (!run) {
      const [created] = await this.database.db
        .insert(renderRuns)
        .values({ jobId: draft.jobId, draftVersionId, traceId, status: 'queued', attempt: 0 })
        .returning();
      run = created!;
    }
    if (run.status === 'succeeded' || run.status === 'failed') return;
    if (run.attempt >= c.RENDER_MAX_ATTEMPTS) {
      await this.failVersion(draft, version, run, 'RENDER_TIMEOUT', 'Исчерпан лимит попыток рендера', traceId);
      return;
    }
    const now = new Date();
    const [claimed] = await this.database.db
      .update(renderRuns)
      .set({
        status: 'running',
        attempt: run.attempt + 1,
        workerId: c.workerId,
        leaseExpiresAt: new Date(now.getTime() + c.RENDER_LEASE_MS),
        heartbeatAt: now,
        startedAt: run.startedAt ?? now,
        finishedAt: null,
        errorCode: null,
        errorMessage: null,
      })
      .where(and(eq(renderRuns.id, run.id), inArray(renderRuns.status, ['queued', 'retrying'])))
      .returning();
    if (!claimed) return;
    await this.database.db
      .update(draftVersions)
      .set({ status: 'rendering', errorCode: null, errorMessage: null })
      .where(and(eq(draftVersions.id, draftVersionId), inArray(draftVersions.status, ['pending', 'rendering', 'failed'])));
    this.log.info(
      { event: 'render.started', draftVersionId, attempt: claimed.attempt, traceId },
      'render started',
    );
    const heartbeat = setInterval(() => {
      const ts = new Date();
      void this.database.db
        .update(renderRuns)
        .set({ heartbeatAt: ts, leaseExpiresAt: new Date(ts.getTime() + c.RENDER_LEASE_MS) })
        .where(eq(renderRuns.id, run.id))
        .catch(() => undefined);
    }, c.RENDER_HEARTBEAT_MS);
    heartbeat.unref?.();
    try {
      const manifest = version.manifest as unknown as RenderManifest;
      const issues = assertManifestSafe(manifest);
      if (issues.length > 0) throw new RenderFailure('RENDER_FAILED', `Manifest небезопасен: ${issues.join('; ')}`);
      const output = await this.renderFiles(draft, version, manifest, traceId);
      const nowDone = new Date();
      await this.database.db.transaction(async (tx) => {
        const current = (await tx.select().from(draftVersions).where(eq(draftVersions.id, draftVersionId)).for('update'))[0];
        if (!current || !['pending', 'rendering', 'failed'].includes(current.status)) return;
        await tx
          .update(draftVersions)
          .set({
            status: 'ready',
            withoutMusicStorageKey: output.withoutMusicKey,
            withMusicStorageKey: output.withMusicKey,
            checksums: output.checksums,
            durationSec: output.durationSec,
            width: output.width,
            height: output.height,
            fps: output.fps,
            codec: output.codec,
            audio: output.audio,
            ffprobe: output.ffprobe,
            errorCode: null,
            errorMessage: null,
          })
          .where(eq(draftVersions.id, draftVersionId));
        await tx
          .update(renderRuns)
          .set({ status: 'succeeded', finishedAt: nowDone, leaseExpiresAt: null, errorCode: null, errorMessage: null })
          .where(eq(renderRuns.id, run.id));
      });
      this.log.info(
        { event: 'render.completed', draftVersionId, variants: output.checksums, durationSec: output.durationSec, traceId },
        'render completed',
      );
    } catch (error) {
      clearInterval(heartbeat);
      const code = error instanceof RenderFailure ? error.code : 'RENDER_FAILED';
      const message = error instanceof Error ? error.message : 'Ошибка рендера';
      const attempt = claimed.attempt;
      if (attempt < c.RENDER_MAX_ATTEMPTS) {
        await this.database.db
          .update(renderRuns)
          .set({ status: 'retrying', leaseExpiresAt: null, errorCode: code, errorMessage: message.slice(0, 1000) })
          .where(eq(renderRuns.id, run.id));
        await this.database.db
          .update(draftVersions)
          .set({ status: 'pending', errorCode: code, errorMessage: message.slice(0, 1000) })
          .where(eq(draftVersions.id, draftVersionId));
        this.log.warn(
          { event: 'render.retry.scheduled', draftVersionId, attempt, errorCode: code, traceId },
          'render attempt failed; retry scheduled',
        );
        const backoff = Math.min(30_000, c.EMBEDDING_RETRY_BASE_MS * 2 ** (attempt - 1));
        await new Promise((resolve) => setTimeout(resolve, backoff));
        await this.queue.sendRenderTask({ draftVersionId, traceId }).catch(() => undefined);
        return;
      }
      await this.failVersion(draft, version, run, code, message, traceId);
      this.log.error({ event: 'render.failed', draftVersionId, attempt, errorCode: code, traceId }, 'render failed');
    } finally {
      clearInterval(heartbeat);
    }
  }

  private async failVersion(
    draft: DraftRow,
    version: DraftVersionRow,
    run: RenderRunRow,
    code: string,
    message: string,
    traceId: string,
  ): Promise<void> {
    const now = new Date();
    await this.database.db.transaction(async (tx) => {
      const current = (await tx.select().from(draftVersions).where(eq(draftVersions.id, version.id)).for('update'))[0];
      if (current && ['pending', 'rendering', 'failed'].includes(current.status)) {
        await tx
          .update(draftVersions)
          .set({ status: 'failed', errorCode: code, errorMessage: message.slice(0, 1000) })
          .where(eq(draftVersions.id, version.id));
      }
      await tx
        .update(renderRuns)
        .set({ status: 'failed', finishedAt: now, leaseExpiresAt: null, errorCode: code, errorMessage: message.slice(0, 1000) })
        .where(eq(renderRuns.id, run.id));
    });
    void draft;
    this.log.error({ event: 'render.failed', draftVersionId: version.id, errorCode: code, traceId }, message);
  }

  private async renderFiles(
    draft: DraftRow,
    version: DraftVersionRow,
    manifest: RenderManifest,
    traceId: string,
  ): Promise<{
    withoutMusicKey: string;
    withMusicKey: string | null;
    checksums: Record<string, string>;
    durationSec: number;
    width: number;
    height: number;
    fps: number;
    codec: string;
    audio: boolean;
    ffprobe: Record<string, unknown>;
  }> {
    const c = this.config.get();
    const tmpRoot = path.join(c.RENDER_TMP_DIR, `render-${randomUUID()}`);
    fs.mkdirSync(tmpRoot, { recursive: true });
    const deadline = Date.now() + c.RENDER_TIMEOUT_MS;
    const remaining = (): number => {
      const ms = deadline - Date.now();
      if (ms <= 0) throw new RenderFailure('RENDER_TIMEOUT', 'Рендер превысил таймаут');
      return ms;
    };
    const fontFile = findFontFile(c.RENDER_FONT_PATH);
    try {
      const sceneFiles: string[] = [];
      for (const [index, scene] of manifest.scenes.entries()) {
        const duration = Math.max(0.2, Number(scene.duration_sec) || 1);
        const sceneFile = path.join(tmpRoot, `scene-${index + 1}.mp4`);
        const args: string[] = [
          '-hide_banner',
          '-loglevel',
          'error',
          '-f',
          'lavfi',
          '-i',
          `color=c=${scene.background_color || '#111111'}:s=1080x1920:r=30:d=${duration}`,
        ];
        if (scene.text && scene.text.trim().length > 0) {
          const textFile = path.join(tmpRoot, `scene-${index + 1}.txt`);
          fs.writeFileSync(textFile, scene.text, 'utf8');
          const fontArg = fontFile
            ? `fontfile='${escapeFilterValue(fontFile)}':`
            : `font=Sans:`;
          const filter = `drawtext=${fontArg}textfile='${escapeFilterValue(textFile)}':expansion=none:fontcolor=white:fontsize=64:line_spacing=14:x=(w-text_w)/2:y=(h-text_h)/2:box=1:boxcolor=black@0.35:boxborderw=28`;
          args.push('-vf', filter);
        }
        args.push(
          '-c:v',
          'libx264',
          '-preset',
          'veryfast',
          '-pix_fmt',
          'yuv420p',
          '-r',
          '30',
          '-t',
          String(duration),
          '-an',
          '-y',
          sceneFile,
        );
        await runFfmpeg(c.FFMPEG_PATH, args, remaining());
        sceneFiles.push(sceneFile);
      }
      const listFile = path.join(tmpRoot, 'scenes.txt');
      fs.writeFileSync(
        listFile,
        sceneFiles.map((file) => `file '${file.replace(/\\/g, '/').replace(/'/g, "'\\''")}'`).join('\n'),
        'utf8',
      );
      const withoutMusicFile = path.join(tmpRoot, 'without_music.mp4');
      const total = manifestTotalDurationSec(manifest);
      await runFfmpeg(
        c.FFMPEG_PATH,
        [
          '-hide_banner',
          '-loglevel',
          'error',
          '-f',
          'concat',
          '-safe',
          '0',
          '-i',
          listFile,
          '-c:v',
          'libx264',
          '-preset',
          'veryfast',
          '-pix_fmt',
          'yuv420p',
          '-r',
          '30',
          '-t',
          String(total),
          '-an',
          '-movflags',
          '+faststart',
          '-y',
          withoutMusicFile,
        ],
        remaining(),
      );
      let withMusicFile: string | null = null;
      if (manifest.music) {
        const trackRows = await this.database.db
          .select()
          .from(musicTracks)
          .where(eq(musicTracks.id, manifest.music.track_id))
          .limit(1);
        const track = trackRows[0];
        if (!track || track.profileId !== draft.profileId || track.status !== 'active' || !track.rightsConfirmed) {
          throw new RenderFailure('RENDER_FAILED', 'Трек недоступен/не активен на момент рендера');
        }
        if (track.checksum !== manifest.music.checksum) {
          throw new RenderFailure('RENDER_FAILED', 'Checksum трека не совпадает с manifest');
        }
        const audioBuffer = await this.storage.getObject(track.storageKey);
        const ext = track.mime === 'audio/mpeg' ? '.mp3' : track.mime === 'audio/wav' || track.mime === 'audio/x-wav' ? '.wav' : track.mime === 'audio/ogg' ? '.ogg' : '.m4a';
        const audioFile = path.join(tmpRoot, `music${ext}`);
        fs.writeFileSync(audioFile, audioBuffer);
        withMusicFile = path.join(tmpRoot, 'with_music.mp4');
        await runFfmpeg(
          c.FFMPEG_PATH,
          [
            '-hide_banner',
            '-loglevel',
            'error',
            '-i',
            withoutMusicFile,
            '-stream_loop',
            '-1',
            '-i',
            audioFile,
            '-map',
            '0:v:0',
            '-map',
            '1:a:0',
            '-c:v',
            'copy',
            '-c:a',
            'aac',
            '-b:a',
            '128k',
            '-shortest',
            '-t',
            String(total),
            '-movflags',
            '+faststart',
            '-y',
            withMusicFile,
          ],
          remaining(),
        );
      }
      // ffprobe: без успешной проверки файл не становится ready.
      let withoutProbe;
      try {
        withoutProbe = await probeMedia(withoutMusicFile, c.FFPROBE_PATH);
      } catch (error) {
        if (error instanceof FfprobeUnavailableError) throw new RenderFailure('RENDER_FAILED', 'ffprobe недоступен в окружении worker');
        if (error instanceof MediaProbeError) throw new RenderFailure('RENDER_FAILED', 'ffprobe не смог прочитать результат');
        throw error;
      }
      const withoutIssues = validateProbedOutput(manifest, withoutProbe, 'without_music');
      if (withoutIssues.length > 0) {
        throw new RenderFailure('RENDER_FAILED', `ffprobe without_music: ${withoutIssues.join('; ')}`);
      }
      let withProbe = null as Awaited<ReturnType<typeof probeMedia>> | null;
      if (withMusicFile) {
        withProbe = await probeMedia(withMusicFile, c.FFPROBE_PATH);
        const withIssues = validateProbedOutput(manifest, withProbe, 'with_music');
        if (withIssues.length > 0) {
          throw new RenderFailure('RENDER_FAILED', `ffprobe with_music: ${withIssues.join('; ')}`);
        }
      }

      const prefix = `${c.S3_MEDIA_PREFIX.replace(/\/+$/, '')}/renders/${draft.profileId}/${version.id}`;
      const withoutKey = `${prefix}/without_music.mp4`;
      const withKey = withMusicFile ? `${prefix}/with_music.mp4` : null;
      const checksums: Record<string, string> = {};
      await this.storage.putObject({
        key: withoutKey,
        body: fs.readFileSync(withoutMusicFile),
        contentType: 'video/mp4',
      });
      checksums['without_music'] = sha256File(withoutMusicFile);
      if (withMusicFile && withKey) {
        await this.storage.putObject({
          key: withKey,
          body: fs.readFileSync(withMusicFile),
          contentType: 'video/mp4',
        });
        checksums['with_music'] = sha256File(withMusicFile);
      }
      const durationSec = Math.round(withoutProbe.durationSec ?? total);
      this.log.info({ event: 'render.cleaned', draftVersionId: version.id, traceId }, 'render temp files will be removed');
      return {
        withoutMusicKey: withoutKey,
        withMusicKey: withKey,
        checksums,
        durationSec,
        width: withoutProbe.width ?? 1080,
        height: withoutProbe.height ?? 1920,
        fps: Math.round(withoutProbe.fps ?? 30),
        codec: withoutProbe.videoCodec ?? 'h264',
        audio: Boolean(withProbe?.hasAudio),
        ffprobe: {
          without_music: withoutProbe,
          ...(withProbe ? { with_music: withProbe } : {}),
        },
      };
    } finally {
      try {
        fs.rmSync(tmpRoot, { recursive: true, force: true });
      } catch {
        // ignore cleanup errors
      }
    }
  }

  /**
   * Sweep зависших/потерянных рендеров: lease истёк или задача не была поставлена
   * в очередь. Статус pending/processing не остаётся вечным; частичный файл не ready.
   */
  async sweepStaleRuns(onStart = false): Promise<number> {
    const c = this.config.get();
    const now = new Date();
    const cutoff = new Date(now.getTime() - c.RENDER_LEASE_MS);
    const candidates = await this.database.db
      .select()
      .from(renderRuns)
      .where(
        and(
          inArray(renderRuns.status, ['queued', 'retrying', 'running']),
          onStart
            ? undefined
            : or(
                and(inArray(renderRuns.status, ['queued', 'retrying']), lt(renderRuns.createdAt, cutoff)),
                and(eq(renderRuns.status, 'running'), or(isNull(renderRuns.leaseExpiresAt), lt(renderRuns.leaseExpiresAt, now))),
              ),
        ),
      );
    let recovered = 0;
    for (const run of candidates) {
      const versionRows = await this.database.db
        .select()
        .from(draftVersions)
        .where(eq(draftVersions.id, run.draftVersionId))
        .limit(1);
      const version = versionRows[0];
      if (!version || ['ready', 'approved', 'rejected'].includes(version.status)) continue;
      if (run.attempt >= c.RENDER_MAX_ATTEMPTS) {
        const draftRows = await this.database.db.select().from(drafts).where(eq(drafts.id, version.draftId)).limit(1);
        if (draftRows[0]) {
          await this.failVersion(draftRows[0], version, run, 'RENDER_TIMEOUT', 'Зависший рендер: исчерпан лимит попыток', run.traceId);
        }
        continue;
      }
      await this.database.db
        .update(renderRuns)
        .set({ status: 'queued', leaseExpiresAt: null, heartbeatAt: null, workerId: null })
        .where(eq(renderRuns.id, run.id));
      await this.database.db
        .update(draftVersions)
        .set({ status: 'pending' })
        .where(and(eq(draftVersions.id, version.id), inArray(draftVersions.status, ['pending', 'rendering', 'failed'])));
      await this.queue.sendRenderTask({ draftVersionId: version.id, traceId: run.traceId }).catch(() => undefined);
      recovered += 1;
    }
    if (recovered > 0) this.log.warn({ recovered, onStart }, 'stale render runs recovered');
    return recovered;
  }

  /** Синхронная проверка без запуска: для тестов/диагностики. */
  async pendingCount(): Promise<number> {
    const rows = await this.database.db
      .select({ id: renderRuns.id })
      .from(renderRuns)
      .where(inArray(renderRuns.status, ['queued', 'retrying', 'running']));
    return rows.length;
  }
}
