import { Inject, Injectable } from '@nestjs/common';
import { spawn } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { and, eq, inArray, isNull, lt, or, sql } from 'drizzle-orm';
import type { RenderManifestV2, RenderManifestV3, TemplateMediaKind } from '@reels/contracts';
import { AppConfigService } from '../config';
import { DatabaseService } from '../database/database.service';
import {
  draftVersions,
  drafts,
  mediaAssets,
  musicTracks,
  renderRuns,
  templateMedia,
  type DraftRow,
  type DraftVersionRow,
  type RenderRunRow,
  type TemplateMediaRow,
} from '../database/schema';
import { createLogger } from '../observability/logger';
import { OBJECT_STORAGE, type ObjectStorage } from '../storage/object-storage.port';
import { QueueService } from '../queue/queue.service';
import {
  assertManifestSafe,
  manifestTotalDurationSec,
  renderEngineForManifest,
  validateProbedOutput,
  validateRenderManifestV2,
  validateRenderManifestV3,
  type RenderManifest,
} from './render-manifest';
import { FfprobeUnavailableError, MediaProbeError, probeMedia } from './media-probe';
import { validateRenderMediaAssets } from './render-media-gate';
import {
  REMOTION_RENDERER,
  type RemotionMediaInput,
  type RemotionRendererPort,
} from './render-engine.port';
import { buildLegacyDrawtextFilter, layoutLegacySceneText, type LegacySceneTextLayout } from './legacy-text-layout';

class RenderFailure extends Error {
  constructor(
    readonly code: string,
    message: string,
  ) {
    super(message);
    this.name = 'RenderFailure';
  }
}

/** Коды ошибок рендера, которые можно сохранить в render_runs/draft_versions. */
const RENDER_ERROR_CODES = new Set([
  'RENDER_FAILED',
  'RENDER_TIMEOUT',
  'MANIFEST_INVALID',
  'COMPOSITION_UNSUPPORTED',
  'TEMPLATE_INVALID',
  'TEMPLATE_INCOMPATIBLE',
  'TEMPLATE_MEDIA_REQUIRED',
  'TEMPLATE_MEDIA_RIGHTS_REQUIRED',
  'TEMPLATE_MEDIA_UNAVAILABLE',
  'TEMPLATE_MEDIA_CHECKSUM_MISMATCH',
  'TEMPLATE_MEDIA_UNSUPPORTED',
  'TEMPLATE_AUDIO_UNSUPPORTED',
  'TEXT_OVERFLOW',
  // ADR-025: коды media-RAG/storyboard.v3 в worker-рендере.
  'TEMPLATE_STORYBOARD_MODE_UNSUPPORTED',
  'STORYBOARD_INVALID',
  'STORYBOARD_TIMING_INVALID',
  'STORYBOARD_DURATION_EXCEEDED',
  'STORYBOARD_AUDIO_INVALID',
  'STORYBOARD_VIDEO_TRIM_FORBIDDEN',
  'STORYBOARD_NOT_READY',
  'MEDIA_ASSET_NOT_FOUND',
  'MEDIA_ASSET_UNSUPPORTED',
  'MEDIA_ASSET_RIGHTS_REQUIRED',
  'MEDIA_ASSET_INACTIVE',
  'MEDIA_ASSET_CHECKSUM_MISMATCH',
  'MEDIA_ASSET_DURATION_REQUIRED',
]);

function errorCodeOf(error: unknown): string | undefined {
  if (!error || typeof error !== 'object' || !('code' in error)) return undefined;
  const code = (error as { code?: unknown }).code;
  return typeof code === 'string' && RENDER_ERROR_CODES.has(code) ? code : undefined;
}

function normalizedErrorCode(error: unknown): string {
  if (error instanceof RenderFailure) return error.code;
  return errorCodeOf(error) ?? 'RENDER_FAILED';
}

function mimeEssence(mime: string): string {
  return (mime.split(';')[0] ?? '').trim().toLowerCase();
}

function extensionForMediaMime(mime: string): string | null {
  const map: Record<string, string> = {
    'image/jpeg': '.jpg',
    'image/png': '.png',
    'image/webp': '.webp',
    'video/mp4': '.mp4',
    'video/webm': '.webm',
  };
  return map[mimeEssence(mime)] ?? null;
}

function sha256File(filePath: string): string {
  return createHash('sha256').update(fs.readFileSync(filePath)).digest('hex');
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
  // Шрифты design-code (DejaVu Sans/Liberation Sans) с кириллицей — в приоритете;
  // системный Arial остаётся только аварийным fallback для окружений без них.
  const candidates = [
    explicit,
    '/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf',
    '/usr/share/fonts/dejavu/DejaVuSans.ttf',
    '/usr/share/fonts/truetype/liberation/LiberationSans-Regular.ttf',
    'C:/Windows/Fonts/DejaVuSans.ttf',
    'C:/Windows/Fonts/LiberationSans-Regular.ttf',
    'C:/Windows/Fonts/arial.ttf',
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
    @Inject(REMOTION_RENDERER) private readonly remotion: RemotionRendererPort,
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
    const manifestRaw = version.manifest as unknown;
    const manifestRecord =
      manifestRaw && typeof manifestRaw === 'object' ? (manifestRaw as Record<string, unknown>) : null;
    // Sprint 3.5: движок выбирается по версии манифеста; смешение v1/v2 запрещено.
    const engine = renderEngineForManifest(manifestRaw);
    const compositionType = typeof manifestRecord?.composition_type === 'string' ? manifestRecord.composition_type : undefined;
    const bundleVersion = typeof manifestRecord?.bundle_version === 'string' ? manifestRecord.bundle_version : undefined;
    const designCodeVersion =
      typeof manifestRecord?.design_code_version === 'string' ? manifestRecord.design_code_version : undefined;
    this.log.info(
      {
        event: 'render.started',
        draftVersionId,
        attempt: claimed.attempt,
        traceId,
        engine: engine ?? 'unknown',
        compositionType,
        bundleVersion,
        designCodeVersion,
      },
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
      if (engine === null) {
        throw new RenderFailure('MANIFEST_INVALID', 'Неизвестная версия/движок RenderManifest');
      }
      const isManifestV3 = manifestRecord?.schema_version === 'render-manifest.v3';
      if (engine === 'remotion') {
        // Повторная проверка v2/v3 в worker (та же, что до очереди в API).
        const validation = isManifestV3 ? validateRenderManifestV3(manifestRaw) : validateRenderManifestV2(manifestRaw);
        if (!validation.ok) {
          const first = validation.issues[0];
          const code = first ? errorCodeOf(first) ?? 'MANIFEST_INVALID' : 'MANIFEST_INVALID';
          throw new RenderFailure(
            code,
            `RenderManifest ${isManifestV3 ? 'v3' : 'v2'} невалиден: ${validation.issues.slice(0, 4).map((item) => item.message).join('; ')}`,
          );
        }
      } else {
        const manifest = manifestRaw as unknown as RenderManifest;
        const issues = assertManifestSafe(manifest);
        if (issues.length > 0) throw new RenderFailure('RENDER_FAILED', `Manifest небезопасен: ${issues.join('; ')}`);
      }
      // v2 → Remotion, v1 → ffmpeg (только уже созданные версии). v2 никогда не
      // уходит в ffmpeg-путь; смешения движков и тихой подмены нет.
      const output =
        engine === 'remotion'
          ? isManifestV3
            ? await this.renderFilesV3(draft, version, manifestRaw as unknown as RenderManifestV3, traceId)
            : await this.renderFilesV2(draft, version, manifestRaw as RenderManifestV2, traceId)
          : await this.renderFiles(draft, version, manifestRaw as unknown as RenderManifest, traceId);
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
        {
          event: 'render.completed',
          draftVersionId,
          variants: output.checksums,
          durationSec: output.durationSec,
          traceId,
          engine,
          compositionType,
          bundleVersion,
          designCodeVersion,
        },
        'render completed',
      );
    } catch (error) {
      clearInterval(heartbeat);
      const code = normalizedErrorCode(error);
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
          { event: 'render.retry.scheduled', draftVersionId, attempt, errorCode: code, traceId, engine, compositionType },
          'render attempt failed; retry scheduled',
        );
        const backoff = Math.min(30_000, c.EMBEDDING_RETRY_BASE_MS * 2 ** (attempt - 1));
        await new Promise((resolve) => setTimeout(resolve, backoff));
        await this.queue.sendRenderTask({ draftVersionId, traceId }).catch(() => undefined);
        return;
      }
      await this.failVersion(draft, version, run, code, message, traceId);
      this.log.error({ event: 'render.failed', draftVersionId, attempt, errorCode: code, traceId, engine, compositionType }, 'render failed');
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
      // S35-01 / B35-01: v1-манифест не переписывается; раскладка считается здесь,
      // по тем же safe zones/лимитам/минимуму шрифта design-code.v1. Явная ошибка
      // до ffmpeg вместо молчаливой обрезки у края кадра.
      const sceneLayouts: Array<LegacySceneTextLayout | null> = manifest.scenes.map((scene) => {
        if (!scene.text || scene.text.trim().length === 0) return null;
        const layout = layoutLegacySceneText({
          text: scene.text,
          category: manifest.template.category,
        });
        if (layout.unsupportedGlyphs.length > 0) {
          throw new RenderFailure(
            'TEMPLATE_INVALID',
            `Сцена ${scene.ordinal}: в тексте есть символы без глифов в шрифте ${layout.fontFamily}`,
          );
        }
        if (!layout.fits) {
          throw new RenderFailure(
            'TEXT_OVERFLOW',
            `Сцена ${scene.ordinal}: текст не помещается в зону ${layout.role} при минимальном шрифте ${layout.fontSizePx}px`,
          );
        }
        return layout;
      });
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
        const layout = sceneLayouts[index];
        if (layout) {
          const textFile = path.join(tmpRoot, `scene-${index + 1}.txt`);
          // Перенос уже выполнен по пиксельной ширине; ffmpeg рисует готовые строки.
          fs.writeFileSync(textFile, layout.lines.join('\n'), 'utf8');
          args.push('-vf', buildLegacyDrawtextFilter({ layout, textFile, fontFile }));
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
      const withMusicFile = await this.attachMusic({
        draft,
        music: manifest.music,
        withoutMusicFile,
        tmpRoot,
        remaining,
        totalSec: total,
      });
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
   * ADR-025: рендер RenderManifest v3 (storyboard.v3 + media_assets). Медиа — из
   * приватного S3 с проверкой статуса/прав/checksum; видео целиком (без trim),
   * аудио — 0/1 дорожка без зацикливания с start_sec из манифеста.
   */
  private async renderFilesV3(
    draft: DraftRow,
    version: DraftVersionRow,
    manifest: RenderManifestV3,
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
    try {
      const assetIds = [
        ...new Set([
          ...manifest.scenes.flatMap((scene) => scene.media.map((ref) => ref.asset_id)),
          ...(manifest.audio ? [manifest.audio.asset_id] : []),
        ]),
      ];
      const assetRows =
        assetIds.length === 0
          ? []
          : await this.database.db
              .select()
              .from(mediaAssets)
              .where(and(eq(mediaAssets.profileId, draft.profileId), inArray(mediaAssets.id, assetIds)));
      const assetsById = new Map(assetRows.map((row) => [row.id, row]));
      for (const scene of manifest.scenes) {
        for (const ref of scene.media) {
          const asset = assetsById.get(ref.asset_id);
          if (!asset) throw new RenderFailure('MEDIA_ASSET_NOT_FOUND', `Медиа ${ref.asset_id} не найден в библиотеке`);
          if (asset.status !== 'active') throw new RenderFailure('MEDIA_ASSET_INACTIVE', `Медиа ${ref.asset_id} не активно`);
          if (!asset.rightsConfirmed && !asset.ownerRisk) {
            throw new RenderFailure('MEDIA_ASSET_RIGHTS_REQUIRED', `У медиа ${ref.asset_id} нет прав/owner_risk`);
          }
          if (asset.toxicFlag || asset.nsfwFlag) throw new RenderFailure('MEDIA_ASSET_UNSUPPORTED', `Медиа ${ref.asset_id} помечено toxic/NSFW`);
          if (asset.checksum !== ref.checksum) throw new RenderFailure('MEDIA_ASSET_CHECKSUM_MISMATCH', `Checksum медиа ${ref.asset_id} не совпадает с manifest`);
          if (asset.kind !== ref.kind) throw new RenderFailure('MEDIA_ASSET_UNSUPPORTED', `kind медиа ${ref.asset_id} не совпадает с manifest`);
          if (asset.kind === 'video_meme' && !(Number(asset.durationSec) > 0)) {
            throw new RenderFailure('MEDIA_ASSET_DURATION_REQUIRED', `У видео ${ref.asset_id} нет duration_sec`);
          }
        }
      }
      let audioAsset: (typeof assetRows)[number] | null = null;
      if (manifest.audio) {
        const asset = assetsById.get(manifest.audio.asset_id);
        if (!asset) throw new RenderFailure('MEDIA_ASSET_NOT_FOUND', 'Аудио-ассет не найден в библиотеке');
        if (asset.kind !== 'music') throw new RenderFailure('STORYBOARD_AUDIO_INVALID', 'Аудио должно быть из пула music');
        if (asset.status !== 'active') throw new RenderFailure('MEDIA_ASSET_INACTIVE', 'Аудио-ассет не активен');
        if (!asset.rightsConfirmed && !asset.ownerRisk) throw new RenderFailure('MEDIA_ASSET_RIGHTS_REQUIRED', 'У аудио-ассета нет прав/owner_risk');
        if (asset.checksum !== manifest.audio.checksum) throw new RenderFailure('MEDIA_ASSET_CHECKSUM_MISMATCH', 'Checksum аудио не совпадает с manifest');
        audioAsset = asset;
      }
      const uniqueAssets = new Map(assetRows.map((row) => [row.id, row]));
      const mediaDir = path.join(tmpRoot, 'media');
      fs.mkdirSync(mediaDir, { recursive: true });
      const mediaInputs: RemotionMediaInput[] = [];
      for (const asset of uniqueAssets.values()) {
        const body = await this.storage.getObject(asset.storageKey).catch(() => null);
        if (!body) throw new RenderFailure('MEDIA_ASSET_NOT_FOUND', `Медиа ${asset.id} не загружено из приватного S3`);
        const actualChecksum = createHash('sha256').update(body).digest('hex');
        if (actualChecksum !== asset.checksum) {
          throw new RenderFailure('MEDIA_ASSET_CHECKSUM_MISMATCH', `SHA-256 медиа ${asset.id} не совпадает с ассетом`);
        }
        const mime = mimeEssence(asset.mime);
        const ext = extensionForMediaMime(mime);
        if (!ext) throw new RenderFailure('MEDIA_ASSET_UNSUPPORTED', `Недопустимый MIME медиа ${asset.id}`);
        const sourceFile = path.join(mediaDir, `source-${asset.id}${ext}`);
        fs.writeFileSync(sourceFile, body);
        let filePath = sourceFile;
        if (mime.startsWith('video/')) {
          const transcodedFile = path.join(mediaDir, `transcoded-${asset.id}.mp4`);
          await this.transcodeMediaForRemotionV3(sourceFile, transcodedFile, remaining(), Number(asset.durationSec ?? 0));
          filePath = transcodedFile;
        }
        mediaInputs.push({
          asset_id: asset.id,
          kind: asset.kind as unknown as TemplateMediaKind,
          checksum: asset.checksum,
          file_path: filePath,
          duration_sec: asset.durationSec,
        });
      }
      const outputFile = path.join(tmpRoot, 'remotion.mp4');
      const rendered = await this.remotion.render({
        manifest: manifest as unknown as RenderManifestV2,
        media: mediaInputs,
        work_dir: tmpRoot,
        output_file: outputFile,
        timeout_ms: remaining(),
        trace_id: traceId,
      });
      const withoutMusicFile = rendered.video_file;
      if (!fs.existsSync(withoutMusicFile)) throw new RenderFailure('RENDER_FAILED', 'Remotion не создал итоговый видеофайл');
      let withoutProbe;
      try {
        withoutProbe = await probeMedia(withoutMusicFile, c.FFPROBE_PATH);
      } catch (error) {
        if (error instanceof FfprobeUnavailableError) throw new RenderFailure('RENDER_FAILED', 'ffprobe недоступен в окружении worker');
        if (error instanceof MediaProbeError) throw new RenderFailure('RENDER_FAILED', 'ffprobe не смог прочитать результат');
        throw error;
      }
      const total = manifest.scenes.reduce((sum, scene) => sum + Number(scene.duration_sec || 0), 0);
      const withoutIssues = validateProbedOutput(manifest as unknown as RenderManifest, withoutProbe, 'without_music');
      if (withoutIssues.length > 0) throw new RenderFailure('RENDER_FAILED', `ffprobe without_music: ${withoutIssues.join('; ')}`);
      let withMusicFile: string | null = null;
      if (audioAsset && manifest.audio) {
        const audioBuffer = await this.storage.getObject(audioAsset.storageKey).catch(() => null);
        if (!audioBuffer) throw new RenderFailure('MEDIA_ASSET_NOT_FOUND', 'Аудио не загружено из приватного S3');
        const audioChecksum = createHash('sha256').update(audioBuffer).digest('hex');
        if (audioChecksum !== audioAsset.checksum) throw new RenderFailure('MEDIA_ASSET_CHECKSUM_MISMATCH', 'SHA-256 аудио не совпадает с ассетом');
        const ext = extensionForMediaMime(mimeEssence(audioAsset.mime)) ?? '.mp3';
        const audioFile = path.join(tmpRoot, `audio${ext}`);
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
            '-itsoffset',
            String(manifest.audio.start_sec),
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
      let withProbe = null as Awaited<ReturnType<typeof probeMedia>> | null;
      if (withMusicFile) {
        withProbe = await probeMedia(withMusicFile, c.FFPROBE_PATH);
        const withIssues = validateProbedOutput(manifest as unknown as RenderManifest, withProbe, 'with_music');
        if (withIssues.length > 0) throw new RenderFailure('RENDER_FAILED', `ffprobe with_music: ${withIssues.join('; ')}`);
      }
      const prefix = `${c.S3_MEDIA_PREFIX.replace(/\/+$/, '')}/renders/${draft.profileId}/${version.id}`;
      const withoutKey = `${prefix}/without_music.mp4`;
      const withKey = withMusicFile ? `${prefix}/with_music.mp4` : null;
      const checksums: Record<string, string> = {};
      await this.storage.putObject({ key: withoutKey, body: fs.readFileSync(withoutMusicFile), contentType: 'video/mp4' });
      checksums['without_music'] = sha256File(withoutMusicFile);
      if (withMusicFile && withKey) {
        await this.storage.putObject({ key: withKey, body: fs.readFileSync(withMusicFile), contentType: 'video/mp4' });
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
        ffprobe: { without_music: withoutProbe, ...(withProbe ? { with_music: withProbe } : {}) },
      };
    } finally {
      try {
        fs.rmSync(tmpRoot, { recursive: true, force: true });
      } catch {
        // ignore cleanup errors
      }
    }
  }

  /** Видео v3: полная длительность (без зацикливания и trim), только транскод для Chromium. */
  private async transcodeMediaForRemotionV3(
    inputFile: string,
    outputFile: string,
    timeoutMs: number,
    durationSec: number,
  ): Promise<void> {
    const c = this.config.get();
    await runFfmpeg(
      c.FFMPEG_PATH,
      [
        '-hide_banner',
        '-loglevel',
        'error',
        '-i',
        inputFile,
        ...(durationSec > 0 ? ['-t', String(durationSec)] : []),
        '-an',
        '-c:v',
        'libx264',
        '-preset',
        'veryfast',
        '-crf',
        '20',
        '-pix_fmt',
        'yuv420p',
        '-r',
        '30',
        '-movflags',
        '+faststart',
        '-y',
        outputFile,
      ],
      timeoutMs,
    );
  }

  /**
   * Общий для v1/v2 монтаж `with_music`: video-only + выбранный трек (S3).
   * Трек перепроверяется по профилю/статусу/правам/checksum; иначе — RENDER_FAILED.
   */
  private async attachMusic(input: {
    draft: DraftRow;
    music: { track_id: string; checksum: string } | null;
    withoutMusicFile: string;
    tmpRoot: string;
    remaining: () => number;
    totalSec: number;
  }): Promise<string | null> {
    if (!input.music) return null;
    const c = this.config.get();
    const trackRows = await this.database.db
      .select()
      .from(musicTracks)
      .where(eq(musicTracks.id, input.music.track_id))
      .limit(1);
    const track = trackRows[0];
    if (!track || track.profileId !== input.draft.profileId || track.status !== 'active' || !track.rightsConfirmed) {
      throw new RenderFailure('RENDER_FAILED', 'Трек недоступен/не активен на момент рендера');
    }
    if (track.checksum !== input.music.checksum) {
      throw new RenderFailure('RENDER_FAILED', 'Checksum трека не совпадает с manifest');
    }
    const audioBuffer = await this.storage.getObject(track.storageKey);
    const ext =
      track.mime === 'audio/mpeg'
        ? '.mp3'
        : track.mime === 'audio/wav' || track.mime === 'audio/x-wav'
          ? '.wav'
          : track.mime === 'audio/ogg'
            ? '.ogg'
            : '.m4a';
    const audioFile = path.join(input.tmpRoot, `music${ext}`);
    fs.writeFileSync(audioFile, audioBuffer);
    const withMusicFile = path.join(input.tmpRoot, 'with_music.mp4');
    await runFfmpeg(
      c.FFMPEG_PATH,
      [
        '-hide_banner',
        '-loglevel',
        'error',
        '-i',
        input.withoutMusicFile,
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
        String(input.totalSec),
        '-movflags',
        '+faststart',
        '-y',
        withMusicFile,
      ],
      input.remaining(),
    );
    return withMusicFile;
  }

  /**
   * Видео из template_media транскодируется ffmpeg в Chromium-совместимый
   * промежуточный H.264 без звука и детерминированно зацикливается до 30 с
   * (исходник не меняется; in/out и повтор учитываются композицией по
   * исходной длительности ассета). Это разрешённая операция ffmpeg_media_transcode.
   */
  private async transcodeMediaForRemotion(inputFile: string, outputFile: string, timeoutMs: number): Promise<void> {
    const c = this.config.get();
    await runFfmpeg(
      c.FFMPEG_PATH,
      [
        '-hide_banner',
        '-loglevel',
        'error',
        '-stream_loop',
        '-1',
        '-i',
        inputFile,
        '-t',
        '30',
        '-an',
        '-c:v',
        'libx264',
        '-preset',
        'veryfast',
        '-crf',
        '20',
        '-pix_fmt',
        'yuv420p',
        '-r',
        '30',
        '-movflags',
        '+faststart',
        '-y',
        outputFile,
      ],
      timeoutMs,
    );
  }

  /**
   * Рендер RenderManifest v2: медиа из приватного S3 с проверкой прав/статуса/
   * checksum → Remotion (фиксированный бандл, video-only) → ffprobe →
   * with_music/without_music → приватный S3. Никакого ffmpeg-fallback для v2.
   */
  private async renderFilesV2(
    draft: DraftRow,
    version: DraftVersionRow,
    manifest: RenderManifestV2,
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
    const startedAt = Date.now();
    try {
      // 1. Медиа-ссылки манифеста: существование/активность/права/checksum/kind.
      const assetIds = [
        ...new Set(manifest.scenes.flatMap((scene) => scene.media.map((ref) => ref.asset_id))),
      ];
      const assetRows =
        assetIds.length === 0
          ? []
          : await this.database.db
              .select()
              .from(templateMedia)
              .where(and(eq(templateMedia.profileId, draft.profileId), inArray(templateMedia.id, assetIds)));
      const assetsById = new Map<string, TemplateMediaRow>(assetRows.map((row) => [row.id, row]));
      const mediaIssues = validateRenderMediaAssets(manifest, assetsById);
      if (mediaIssues.length > 0) {
        const firstIssue = mediaIssues[0]!;
        throw new RenderFailure(firstIssue.code, firstIssue.message);
      }
      const uniqueAssets = new Map<string, TemplateMediaRow>();
      for (const scene of manifest.scenes) {
        for (const ref of scene.media) {
          const asset = assetsById.get(ref.asset_id);
          if (asset) uniqueAssets.set(asset.id, asset);
        }
      }

      // 2. Загрузка из приватного S3 + SHA-256 + ffmpeg-транскод видео без звука.
      const mediaDir = path.join(tmpRoot, 'media');
      fs.mkdirSync(mediaDir, { recursive: true });
      const mediaInputs: RemotionMediaInput[] = [];
      for (const asset of uniqueAssets.values()) {
        let body: Buffer;
        try {
          body = await this.storage.getObject(asset.storageKey);
        } catch {
          throw new RenderFailure('TEMPLATE_MEDIA_UNAVAILABLE', `Медиа ${asset.id} не загружено из приватного S3`);
        }
        const actualChecksum = createHash('sha256').update(body).digest('hex');
        if (actualChecksum !== asset.checksum) {
          throw new RenderFailure('TEMPLATE_MEDIA_CHECKSUM_MISMATCH', `SHA-256 медиа ${asset.id} не совпадает с ассетом`);
        }
        const mime = mimeEssence(asset.mime);
        const ext = extensionForMediaMime(mime);
        if (!ext) {
          throw new RenderFailure('TEMPLATE_MEDIA_UNSUPPORTED', `Недопустимый MIME медиа ${asset.id}`);
        }
        const sourceFile = path.join(mediaDir, `source-${asset.id}${ext}`);
        fs.writeFileSync(sourceFile, body);
        let filePath = sourceFile;
        if (mime.startsWith('video/')) {
          const transcodedFile = path.join(mediaDir, `transcoded-${asset.id}.mp4`);
          await this.transcodeMediaForRemotion(sourceFile, transcodedFile, remaining());
          filePath = transcodedFile;
        }
        mediaInputs.push({
          asset_id: asset.id,
          kind: asset.kind,
          checksum: asset.checksum,
          file_path: filePath,
          duration_sec: asset.durationSec,
        });
      }

      // 3. Remotion: фиксированный бандл, video-only. ffmpeg-путь для v2 запрещён.
      const outputFile = path.join(tmpRoot, 'remotion.mp4');
      const rendered = await this.remotion.render({
        manifest,
        media: mediaInputs,
        work_dir: tmpRoot,
        output_file: outputFile,
        timeout_ms: remaining(),
        trace_id: traceId,
      });
      const withoutMusicFile = rendered.video_file;
      if (!fs.existsSync(withoutMusicFile)) {
        throw new RenderFailure('RENDER_FAILED', 'Remotion не создал итоговый видеофайл');
      }

      // 4. ffprobe: без проверки файл не становится ready.
      let withoutProbe;
      try {
        withoutProbe = await probeMedia(withoutMusicFile, c.FFPROBE_PATH);
      } catch (error) {
        if (error instanceof FfprobeUnavailableError) throw new RenderFailure('RENDER_FAILED', 'ffprobe недоступен в окружении worker');
        if (error instanceof MediaProbeError) throw new RenderFailure('RENDER_FAILED', 'ffprobe не смог прочитать результат');
        throw error;
      }
      const total = manifest.scenes.reduce((sum, scene) => sum + Number(scene.duration_sec || 0), 0);
      const withoutIssues = validateProbedOutput(manifest as unknown as RenderManifest, withoutProbe, 'without_music');
      if (withoutIssues.length > 0) {
        throw new RenderFailure('RENDER_FAILED', `ffprobe without_music: ${withoutIssues.join('; ')}`);
      }
      const withMusicFile = await this.attachMusic({
        draft,
        music: manifest.music,
        withoutMusicFile,
        tmpRoot,
        remaining,
        totalSec: total,
      });
      let withProbe = null as Awaited<ReturnType<typeof probeMedia>> | null;
      if (withMusicFile) {
        withProbe = await probeMedia(withMusicFile, c.FFPROBE_PATH);
        const withIssues = validateProbedOutput(manifest as unknown as RenderManifest, withProbe, 'with_music');
        if (withIssues.length > 0) {
          throw new RenderFailure('RENDER_FAILED', `ffprobe with_music: ${withIssues.join('; ')}`);
        }
      }

      // 5. Приватный S3: without_music всегда, with_music только при выбранном треке.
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
      this.log.info(
        {
          event: 'render.v2.rendered',
          draftVersionId: version.id,
          traceId,
          engine: 'remotion',
          compositionType: manifest.composition_type,
          bundleVersion: manifest.bundle_version,
          designCodeVersion: manifest.design_code_version,
          scenes: manifest.scenes.length,
          elapsedMs: Date.now() - startedAt,
        },
        'remotion video rendered',
      );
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
