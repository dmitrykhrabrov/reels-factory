import fs from 'node:fs';
import path from 'node:path';
import {
  makeCancelSignal,
  openBrowser,
  renderMedia,
  selectComposition,
} from '@remotion/renderer';
import type { RenderManifestV2 } from '@reels/contracts';
import { remotionCompositionId } from '../composition-id';
import { buildCompositionProps, mediaFileName } from '../props';
import {
  CompositionPropsError,
  type RenderCompositionProps,
  type RenderMediaFileInput,
} from '../types';
import { missingFontsFor, stageFonts } from './fonts';

/** Ошибка Remotion-движка worker-а с кодом (RENDER_*, MANIFEST_INVALID, TEMPLATE_*). */
export class RemotionRenderError extends Error {
  constructor(
    readonly code: string,
    message: string,
  ) {
    super(message);
    this.name = 'RemotionRenderError';
  }
}

export interface RenderRemotionOptions {
  manifest: RenderManifestV2;
  media: readonly RenderMediaFileInput[];
  workDir: string;
  outputFile: string;
  timeoutMs: number;
  traceId: string;
  bundleDir: string | null | undefined;
  chromiumPath: string | null | undefined;
  fontsDir?: string | null;
  concurrency: number;
  disableSandbox: boolean;
}

export interface RenderRemotionResult {
  /** Итоговый video-only MP4 (H.264, без аудиодорожки). */
  videoFile: string;
}

interface BundleInfo {
  schema_version?: string;
  version?: string;
  design_code_version?: string;
  design_code_versions?: string[];
}

function assertFile(filePath: string, message: string, code = 'RENDER_FAILED'): void {
  let stat: fs.Stats;
  try {
    stat = fs.statSync(filePath);
  } catch {
    throw new RemotionRenderError(code, message);
  }
  if (!stat.isFile() || stat.size === 0) {
    throw new RemotionRenderError(code, message);
  }
}

function readBundleInfo(bundleDir: string): BundleInfo {
  const infoPath = path.join(bundleDir, 'bundle-info.json');
  try {
    return JSON.parse(fs.readFileSync(infoPath, 'utf8')) as BundleInfo;
  } catch {
    throw new RemotionRenderError(
      'RENDER_FAILED',
      'Фиксированный Remotion-бандл не найден или не содержит bundle-info.json (REMOTION_BUNDLE_DIR)',
    );
  }
}

const ERROR_DETAIL_TAIL_CHARS = 4000;
const ERROR_COMPACT_TAIL_CHARS = 900;

function normalizeErrorText(value: string): string {
  return value.replace(/\r\n?/g, '\n').trim();
}

/**
 * Достаёт максимум диагностики из ошибки Remotion/ffmpeg. Ошибки ffmpeg
 * содержат баннер сборки в начале, а реальная причина — в хвосте, поэтому
 * в сообщение кладём последние 4000 символов. Короткий хвост (900) идёт первым,
 * чтобы API (error_message режется до 1000) и лог сохраняли саму причину.
 */
export function formatRemotionErrorDetail(error: unknown): string {
  let raw = '';
  if (error instanceof Error) {
    const record = error as { stderr?: unknown; stdout?: unknown; cause?: unknown };
    const stderr = typeof record.stderr === 'string' ? normalizeErrorText(record.stderr) : '';
    // Если у ошибки есть отдельный stderr (execa/ffmpeg), именно его хвост и
    // является причиной: message может заканчиваться stdout/командой.
    if (stderr.length > 0) {
      raw = stderr;
    } else if (error.message) {
      raw = normalizeErrorText(error.message);
    } else if (record.cause) {
      return formatRemotionErrorDetail(record.cause);
    }
  } else {
    raw = normalizeErrorText(String(error));
  }
  if (raw.length === 0) return 'неизвестная ошибка';
  const tail = raw.slice(-ERROR_DETAIL_TAIL_CHARS);
  const compact = raw.slice(-ERROR_COMPACT_TAIL_CHARS);
  if (tail === compact) return tail;
  return `${compact}\n--- последние ${tail.length} символов вывода ffmpeg/ошибки ---\n${tail}`;
}

/**
 * Worker-рендер одной композиции Remotion:
 *  - фиксированный бандл копируется в рабочий каталог (код композиций не меняется);
 *  - медиа кладутся в public/media копии бандла, шрифты — в public/fonts;
 *  - headless Chrome Headless Shell из REMOTION_CHROMIUM_PATH, без скачивания;
 *  - H.264 1080×1920 30 fps, video-only, concurrency из env;
 *  - общий таймаут/cancel, очистка serve-каталога и закрытие браузера.
 */
export async function renderRemotionVideo(options: RenderRemotionOptions): Promise<RenderRemotionResult> {
  const { manifest } = options;
  if (!Number.isFinite(options.timeoutMs) || options.timeoutMs <= 0) {
    throw new RemotionRenderError('RENDER_TIMEOUT', 'Рендер превысил таймаут');
  }
  if (!options.bundleDir || options.bundleDir.trim().length === 0) {
    throw new RemotionRenderError('RENDER_FAILED', 'REMOTION_BUNDLE_DIR не задан в окружении worker');
  }
  const bundleDir = path.resolve(options.bundleDir);
  let bundleStat: fs.Stats;
  try {
    bundleStat = fs.statSync(bundleDir);
  } catch {
    throw new RemotionRenderError('RENDER_FAILED', 'REMOTION_BUNDLE_DIR не найден в образе worker');
  }
  if (!bundleStat.isDirectory()) {
    throw new RemotionRenderError('RENDER_FAILED', 'REMOTION_BUNDLE_DIR должен быть каталогом');
  }
  assertFile(path.join(bundleDir, 'index.html'), 'В Remotion-бандле нет index.html');
  const bundleInfo = readBundleInfo(bundleDir);
  if (bundleInfo.schema_version && bundleInfo.schema_version !== 'remotion-bundle.v1') {
    throw new RemotionRenderError('MANIFEST_INVALID', 'Неподдерживаемая схема Remotion-бандла');
  }
  if (bundleInfo.version !== manifest.bundle_version) {
    throw new RemotionRenderError(
      'MANIFEST_INVALID',
      `Версия бандла ${String(bundleInfo.version)} не совпадает с манифестом ${manifest.bundle_version}`,
    );
  }
  const supportedDesignCodes =
    Array.isArray(bundleInfo.design_code_versions) && bundleInfo.design_code_versions.length > 0
      ? bundleInfo.design_code_versions
      : bundleInfo.design_code_version
        ? [bundleInfo.design_code_version]
        : [];
  if (!supportedDesignCodes.includes(manifest.design_code_version)) {
    throw new RemotionRenderError(
      'MANIFEST_INVALID',
      `Версия дизайн-кода манифеста ${String(manifest.design_code_version)} не поддерживается бандлом (${supportedDesignCodes.join(', ') || 'не указана'})`,
    );
  }
  if (!options.chromiumPath || options.chromiumPath.trim().length === 0) {
    throw new RemotionRenderError('RENDER_FAILED', 'REMOTION_CHROMIUM_PATH не задан в окружении worker');
  }
  assertFile(options.chromiumPath, 'REMOTION_CHROMIUM_PATH (Chrome Headless Shell) не найден в образе worker');
  if (!Number.isInteger(options.concurrency) || options.concurrency < 1) {
    throw new RemotionRenderError('RENDER_FAILED', 'REMOTION_CONCURRENCY должна быть целой ≥ 1');
  }

  // Проверки props/раскладки/медиа — до запуска Chromium.
  const props: RenderCompositionProps = buildCompositionProps(manifest, options.media);

  fs.mkdirSync(options.workDir, { recursive: true });
  fs.mkdirSync(path.dirname(options.outputFile), { recursive: true });
  const serveDir = path.join(options.workDir, 'remotion-serve');
  try {
    fs.rmSync(serveDir, { recursive: true, force: true });
    fs.cpSync(bundleDir, serveDir, { recursive: true });

    const publicDir = path.join(serveDir, 'public');
    const mediaDir = path.join(publicDir, 'media');
    fs.mkdirSync(mediaDir, { recursive: true });
    for (const file of options.media) {
      assertFile(file.file_path, `Локальный медиа-файл ${file.asset_id} недоступен`, 'TEMPLATE_MEDIA_UNAVAILABLE');
      fs.copyFileSync(file.file_path, path.join(mediaDir, mediaFileName(file.asset_id, file.file_path)));
    }

    if (options.fontsDir) {
      stageFonts(path.join(publicDir, 'fonts'), options.fontsDir);
    }
    const missingFonts = missingFontsFor(publicDir, props.fonts);
    if (missingFonts.length > 0) {
      throw new RemotionRenderError(
        'RENDER_FAILED',
        `В бандле/REMOTION_FONTS_DIR нет шрифтов с кириллицей: ${missingFonts.join(', ')}`,
      );
    }
  } catch (error) {
    // Ошибка подготовки копии бандла/медиа/шрифтов не должна оставлять serve-каталог.
    try {
      fs.rmSync(serveDir, { recursive: true, force: true });
    } catch {
      // ignore cleanup errors
    }
    throw error;
  }

  const chromiumOptions = {
    ...(options.disableSandbox ? { flags: { 'no-sandbox': true } } : {}),
  };
  const browserOptions = {
    browserExecutable: options.chromiumPath,
    chromiumOptions,
    chromeMode: 'headless-shell' as const,
    logLevel: 'error' as const,
  };
  const inputProps = props as unknown as Record<string, unknown>;
  // Remotion id не допускает '_': type из манифеста → валидный id бандла.
  const compositionId = remotionCompositionId(props.composition_type);

  let browser: Awaited<ReturnType<typeof openBrowser>> | undefined;
  let timedOut = false;
  const { cancel, cancelSignal } = makeCancelSignal();
  const timer = setTimeout(() => {
    timedOut = true;
    cancel();
  }, options.timeoutMs);
  timer.unref?.();

  try {
    browser = await openBrowser('chrome', browserOptions);
    const composition = await selectComposition({
      serveUrl: serveDir,
      id: compositionId,
      inputProps,
      puppeteerInstance: browser,
      browserExecutable: options.chromiumPath,
      chromiumOptions,
      chromeMode: 'headless-shell',
      cancelSignal,
      timeoutInMilliseconds: options.timeoutMs,
      logLevel: 'error',
    });
    if (composition.width !== 1080 || composition.height !== 1920 || composition.fps !== 30) {
      throw new RemotionRenderError('RENDER_FAILED', 'Remotion вернул неверный формат композиции (ожидается 1080×1920 30 fps)');
    }
    if (composition.durationInFrames !== props.duration_in_frames) {
      throw new RemotionRenderError(
        'MANIFEST_INVALID',
        `Длительность композиции ${composition.durationInFrames} не совпадает с манифестом ${props.duration_in_frames}`,
      );
    }
    await renderMedia({
      composition,
      serveUrl: serveDir,
      codec: 'h264',
      outputLocation: options.outputFile,
      inputProps,
      pixelFormat: 'yuv420p',
      imageFormat: 'jpeg',
      crf: 18,
      x264Preset: 'veryfast',
      concurrency: options.concurrency,
      muted: true,
      enforceAudioTrack: false,
      overwrite: true,
      // Remotion 4.0.550 по умолчанию включает parallel encoding с отдельным
      // pre-stitcher-ffmpeg (image2pipe/remotionshm). На worker-е с concurrency 1
      // и жёстким mem_limit этот путь не нужен и даёт отдельный контур отказа;
      // classic image-sequence + stitch (ниже) проверен с тем же ffmpeg Remotion.
      disallowParallelEncoding: true,
      // Явно фиксируем: без NVENC/аппаратных энкодеров и без color-space
      // конвертации (zscale), чтобы ffmpeg-путь был предсказуем в образе.
      hardwareAcceleration: 'disable',
      colorSpace: 'default',
      puppeteerInstance: browser,
      browserExecutable: options.chromiumPath,
      chromiumOptions,
      chromeMode: 'headless-shell',
      cancelSignal,
      timeoutInMilliseconds: options.timeoutMs,
      logLevel: 'error',
    });
    assertFile(options.outputFile, 'Remotion не создал итоговый видеофайл');
    return { videoFile: options.outputFile };
  } catch (error) {
    if (timedOut) {
      throw new RemotionRenderError('RENDER_TIMEOUT', 'Remotion-рендер превысил таймаут');
    }
    if (error instanceof CompositionPropsError || error instanceof RemotionRenderError) throw error;
    throw new RemotionRenderError('RENDER_FAILED', `Remotion-рендер не удался: ${formatRemotionErrorDetail(error)}`);
  } finally {
    clearTimeout(timer);
    cancel();
    if (browser) {
      await Promise.race([
        browser.close({ silent: true }).catch(() => undefined),
        new Promise((resolve) => setTimeout(resolve, 5000).unref?.()),
      ]);
    }
    try {
      fs.rmSync(serveDir, { recursive: true, force: true });
    } catch {
      // временный каталог очищается worker-ом в любом случае (в его work_dir)
    }
  }
}
