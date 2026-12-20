import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import {
  makeCancelSignal,
  openBrowser,
  renderStill,
  selectComposition,
} from '@remotion/renderer';
import {
  DESIGN_CODE_VERSIONS,
  DESIGN_CODE_V2_VERSION,
  DESIGN_CODE_V3_VERSION,
  RENDERER_BUNDLE_VERSION,
} from '@reels/contracts';
import { remotionCompositionId } from '../../src/composition-id';
import { missingFontsFor, stageFonts } from '../../src/engine/fonts';
import { buildCompositionProps, mediaFileName } from '../../src/props';
import type { RenderCompositionProps } from '../../src/types';
import {
  AUTHOR_VIDEO_FILE,
  MEME_FILE,
  PHOTO_FILES,
  type TestMedia,
} from '../support/fixtures';
import {
  buildReferenceCases,
  type ReferenceMediaSet,
} from '../support/reference-fixtures';
import {
  buildReferenceFramesManifest,
  type ReferenceFrameRecord,
  type ReferenceFrameText,
} from '../support/reference-manifest';

/**
 * Детерминированный рендер эталонных still-кадров (PNG) design-code.v1/v2
 * по 4 типам Sprint 3.5. Запуск: pnpm --filter @reels/remotion run reference-frames.
 *
 * Требует:
 *  - собранный фиксированный бандл (REMOTION_BUNDLE_DIR или packages/remotion/dist/bundle);
 *  - Chrome Headless Shell (REMOTION_CHROMIUM_PATH или node_modules/.remotion/...);
 *  - локальный ffmpeg для синтетических тестовых медиа (FFMPEG_PATH или ffmpeg).
 * Рантайм-загрузок нет: все шрифты/медиа локальные.
 */

const STILL_TIMEOUT_MS = 120_000;
const FONT_FAMILIES = ['DejaVu Sans', 'Liberation Sans'];
const GENERATED_PNG_RE =
  /^(photo_slideshow|meme_caption|author_intro_memes|quote_card|quote_micro)-(short|max|long-word|zones|author-intro|v2-max|v2-list|v2-b-zones|v3-max|v3-zones|v3-list|v3-b-zones|v3-author-intro)\.png$/;

function findRepoRoot(startDir: string): string {
  let dir = path.resolve(startDir);
  for (;;) {
    if (fs.existsSync(path.join(dir, 'pnpm-workspace.yaml'))) return dir;
    const parent = path.dirname(dir);
    if (parent === dir) throw new Error('Не найден корень монорепы (pnpm-workspace.yaml)');
    dir = parent;
  }
}

function findChrome(repoRoot: string): string {
  const configured = process.env.REMOTION_CHROMIUM_PATH;
  if (configured && configured.trim().length > 0) {
    if (!fs.existsSync(configured)) {
      throw new Error(`REMOTION_CHROMIUM_PATH не найден: ${configured}`);
    }
    return path.resolve(configured);
  }
  const base = path.join(repoRoot, 'node_modules', '.remotion', 'chrome-headless-shell');
  if (fs.existsSync(base)) {
    const entries = fs.readdirSync(base, { recursive: true }) as string[];
    for (const entry of entries) {
      const candidate = path.join(base, entry);
      const name = path.basename(candidate).toLowerCase();
      if (
        (name === 'chrome-headless-shell.exe' ||
          name === 'chrome-headless-shell' ||
          name === 'chrome-headless-shell-linux64') &&
        fs.statSync(candidate).isFile()
      ) {
        return candidate;
      }
    }
  }
  throw new Error(
    'Chrome Headless Shell не найден: задайте REMOTION_CHROMIUM_PATH или установите browser в node_modules/.remotion',
  );
}

function requireFile(filePath: string, label: string): void {
  let stat: fs.Stats;
  try {
    stat = fs.statSync(filePath);
  } catch {
    throw new Error(`${label} не найден: ${filePath}`);
  }
  if (!stat.isFile() || stat.size === 0) throw new Error(`${label} пуст: ${filePath}`);
}

function sha256File(filePath: string): string {
  return createHash('sha256').update(fs.readFileSync(filePath)).digest('hex');
}

function runFfmpeg(ffmpegPath: string, args: string[]): void {
  const result = spawnSync(ffmpegPath, ['-hide_banner', '-loglevel', 'error', '-y', ...args], {
    stdio: 'ignore',
    windowsHide: true,
  });
  if (result.error || result.status !== 0) {
    throw new Error(
      `ffmpeg не смог подготовить тестовое медиа: ${result.error?.message ?? `exit ${String(result.status)}`}`,
    );
  }
}

function makeSyntheticMedia(
  ffmpegPath: string,
  mediaDir: string,
): ReferenceMediaSet & { files: string[] } {
  fs.mkdirSync(mediaDir, { recursive: true });
  const photoColors = ['white', 'gray', 'lightblue'];
  const photoPaths = photoColors.map((_, index) => path.join(mediaDir, `photo-${index + 1}.png`));
  for (const [index, filePath] of photoPaths.entries()) {
    runFfmpeg(ffmpegPath, [
      '-f',
      'lavfi',
      '-i',
      `color=c=${photoColors[index]}:s=1080x1920`,
      '-frames:v',
      '1',
      filePath,
    ]);
  }
  const memePath = path.join(mediaDir, 'meme.png');
  runFfmpeg(ffmpegPath, ['-f', 'lavfi', '-i', 'color=c=orange:s=1080x1920', '-frames:v', '1', memePath]);
  const authorVideoPath = path.join(mediaDir, 'author-video.mp4');
  runFfmpeg(ffmpegPath, [
    '-f',
    'lavfi',
    '-i',
    'color=c=purple:s=1080x1920:r=30:d=2',
    '-c:v',
    'libx264',
    '-preset',
    'ultrafast',
    '-pix_fmt',
    'yuv420p',
    '-an',
    authorVideoPath,
  ]);

  const photos: TestMedia[] = PHOTO_FILES.map((file, index) => ({
    ...file,
    file_path: photoPaths[index]!,
    checksum: sha256File(photoPaths[index]!),
    duration_sec: null,
  }));
  const meme: TestMedia = {
    ...MEME_FILE,
    file_path: memePath,
    checksum: sha256File(memePath),
    duration_sec: null,
  };
  const authorVideo: TestMedia = {
    ...AUTHOR_VIDEO_FILE,
    file_path: authorVideoPath,
    checksum: sha256File(authorVideoPath),
    duration_sec: 2,
  };
  return {
    photos,
    meme,
    authorVideo,
    files: [...photoPaths, memePath, authorVideoPath],
  };
}

function pngSize(filePath: string): { width: number; height: number } {
  const buffer = fs.readFileSync(filePath);
  const signature = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  if (buffer.length < 24 || !buffer.subarray(0, 8).equals(signature)) {
    throw new Error(`Не PNG: ${filePath}`);
  }
  return { width: buffer.readUInt32BE(16), height: buffer.readUInt32BE(20) };
}

function textSlotsForManifest(props: RenderCompositionProps, sceneOrdinal: number): ReferenceFrameText[] {
  const scene = props.scenes[sceneOrdinal - 1];
  if (!scene) throw new Error(`Нет сцены ${sceneOrdinal} в props`);
  return scene.texts.map((text) => ({
    slot_id: text.slot_id,
    role: text.role,
    content: text.content,
    lines: [...text.lines],
    font_size_px: text.font_size_px,
    line_height: text.line_height,
    font_family: text.font_family,
    plate: text.plate ? { ...text.plate } : null,
    list: text.list ? text.list.map((item) => ({ marker: item.marker, lines: [...item.lines] })) : null,
    hanging_indent_px: text.hanging_indent_px,
  }));
}

interface BundleInfo {
  version?: string;
  design_code_version?: string;
  design_code_versions?: string[];
  remotion_version?: string | null;
}

async function main(): Promise<void> {
  const packageRoot = path.resolve(__dirname, '..', '..', '..');
  const repoRoot = findRepoRoot(packageRoot);
  const bundleDir = path.resolve(
    process.env.REMOTION_BUNDLE_DIR || path.join(packageRoot, 'dist', 'bundle'),
  );
  const chromiumPath = findChrome(repoRoot);
  const ffmpegPath = process.env.FFMPEG_PATH || 'ffmpeg';
  const fontsDir = process.env.REMOTION_FONTS_DIR && process.env.REMOTION_FONTS_DIR.trim().length > 0
    ? process.env.REMOTION_FONTS_DIR
    : null;
  const disableSandbox = process.env.REMOTION_DISABLE_SANDBOX === 'true';

  requireFile(path.join(bundleDir, 'index.html'), 'Remotion-бандл index.html');
  const bundleInfoPath = path.join(bundleDir, 'bundle-info.json');
  requireFile(bundleInfoPath, 'Remotion bundle-info.json');
  const bundleInfo = JSON.parse(fs.readFileSync(bundleInfoPath, 'utf8')) as BundleInfo;
  if (bundleInfo.version !== RENDERER_BUNDLE_VERSION) {
    throw new Error(
      `Версия бандла ${String(bundleInfo.version)} не совпадает с ${RENDERER_BUNDLE_VERSION}: пересоберите bundle`,
    );
  }
  const supportedDesignCodes =
    Array.isArray(bundleInfo.design_code_versions) && bundleInfo.design_code_versions.length > 0
      ? bundleInfo.design_code_versions
      : bundleInfo.design_code_version
        ? [bundleInfo.design_code_version]
        : [];
  const missingDesignCodes = DESIGN_CODE_VERSIONS.filter((version) => !supportedDesignCodes.includes(version));
  if (missingDesignCodes.length > 0) {
    throw new Error(
      `Бандл не поддерживает версии дизайн-кода: ${missingDesignCodes.join(', ')} (сейчас ${supportedDesignCodes.join(', ') || 'не указаны'})`,
    );
  }
  requireFile(chromiumPath, 'Chrome Headless Shell');
  const ffmpegCheck = spawnSync(ffmpegPath, ['-version'], { stdio: 'ignore', windowsHide: true });
  if (ffmpegCheck.error || ffmpegCheck.status !== 0) {
    throw new Error('ffmpeg недоступен: нужны синтетические тестовые медиа (FFMPEG_PATH/ffmpeg)');
  }
  // F-18: v3-эталоны идут в отдельный каталог/манифест, чтобы не переписывать
  // v1/v2-кадры и их manifest; legacy-набор, наоборот, не включает v3.
  const v3Only =
    process.argv.includes('--v3') || process.env.REFERENCE_FRAMES_SET === 'v3';
  const outDir = path.join(
    repoRoot,
    'docs',
    'reference-frames',
    v3Only ? 'sprint-3.5-v3' : 'sprint-3.5',
  );

  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'reels-reference-frames-'));
  const workDir = path.join(tmpRoot, 'work');
  const renderedDir = path.join(tmpRoot, 'rendered');
  const mediaDir = path.join(tmpRoot, 'media');
  const serveDir = path.join(workDir, 'remotion-serve');
  let browser: Awaited<ReturnType<typeof openBrowser>> | undefined;

  try {
    fs.mkdirSync(renderedDir, { recursive: true });
    const media = makeSyntheticMedia(ffmpegPath, mediaDir);
    const allCases = buildReferenceCases(media);
    const cases = v3Only
      ? allCases.filter((item) => item.variant.startsWith('v3-'))
      : allCases.filter((item) => !item.variant.startsWith('v3-'));

    // Проверяем все props/раскладки до запуска браузера; это же даёт target-тексты.
    const prepared = cases.map((referenceCase) => ({
      referenceCase,
      props: buildCompositionProps(referenceCase.manifest, referenceCase.media),
    }));
    for (const { referenceCase, props } of prepared) {
      const scene = props.scenes[referenceCase.targetSceneOrdinal - 1];
      if (!scene) throw new Error(`${referenceCase.id}: нет целевой сцены`);
      if (referenceCase.frame < scene.start_frame || referenceCase.frame >= scene.start_frame + scene.duration_frames) {
        throw new Error(`${referenceCase.id}: кадр ${referenceCase.frame} вне целевой сцены`);
      }
    }

    fs.mkdirSync(mediaDir, { recursive: true });
    fs.mkdirSync(path.dirname(serveDir), { recursive: true });
    fs.cpSync(bundleDir, serveDir, { recursive: true });
    const publicDir = path.join(serveDir, 'public');
    const publicMediaDir = path.join(publicDir, 'media');
    fs.mkdirSync(publicMediaDir, { recursive: true });
    for (const file of media.files) {
      const mediaFile = media.photos.find((item) => item.file_path === file) ??
        (media.meme.file_path === file ? media.meme : media.authorVideo);
      fs.copyFileSync(file, path.join(publicMediaDir, mediaFileName(mediaFile.asset_id, file)));
    }
    if (fontsDir) stageFonts(path.join(publicDir, 'fonts'), fontsDir);
    const missingFonts = missingFontsFor(publicDir, FONT_FAMILIES);
    if (missingFonts.length > 0) {
      throw new Error(`В бандле/REMOTION_FONTS_DIR нет шрифтов: ${missingFonts.join(', ')}`);
    }

    const chromiumOptions = {
      ...(disableSandbox ? { flags: { 'no-sandbox': true } } : {}),
    };
    browser = await openBrowser('chrome', {
      browserExecutable: chromiumPath,
      chromiumOptions,
      chromeMode: 'headless-shell',
      logLevel: 'error',
    });

    const records: ReferenceFrameRecord[] = [];
    for (const { referenceCase, props } of prepared) {
      const inputProps = props as unknown as Record<string, unknown>;
      const compositionId = remotionCompositionId(props.composition_type);
      const composition = await selectComposition({
        serveUrl: serveDir,
        id: compositionId,
        inputProps,
        puppeteerInstance: browser,
        browserExecutable: chromiumPath,
        chromiumOptions,
        chromeMode: 'headless-shell',
        timeoutInMilliseconds: STILL_TIMEOUT_MS,
        logLevel: 'error',
      });
      if (composition.width !== 1080 || composition.height !== 1920 || composition.fps !== 30) {
        throw new Error(`${referenceCase.id}: неверный формат композиции`);
      }
      if (composition.durationInFrames !== props.duration_in_frames) {
        throw new Error(`${referenceCase.id}: длительность композиции не совпадает с props`);
      }
      const output = path.join(renderedDir, referenceCase.fileName);
      const { cancel, cancelSignal } = makeCancelSignal();
      const timer = setTimeout(() => cancel(), STILL_TIMEOUT_MS);
      timer.unref?.();
      try {
        await renderStill({
          composition,
          serveUrl: serveDir,
          output,
          frame: referenceCase.frame,
          inputProps,
          imageFormat: 'png',
          puppeteerInstance: browser,
          browserExecutable: chromiumPath,
          chromiumOptions,
          chromeMode: 'headless-shell',
          cancelSignal,
          overwrite: true,
          timeoutInMilliseconds: STILL_TIMEOUT_MS,
          logLevel: 'error',
        });
      } finally {
        clearTimeout(timer);
      }
      const size = pngSize(output);
      if (size.width !== 1080 || size.height !== 1920) {
        throw new Error(`${referenceCase.id}: PNG ${size.width}×${size.height} вместо 1080×1920`);
      }
      records.push({
        case: referenceCase,
        checksum_sha256: sha256File(output),
        width: size.width,
        height: size.height,
        texts: textSlotsForManifest(props, referenceCase.targetSceneOrdinal),
      });
      console.log(
        `reference frame ${records.length}/${prepared.length}: ${referenceCase.fileName} (frame ${referenceCase.frame})`,
      );
    }

    const manifest = buildReferenceFramesManifest({
      frames: records,
      meta: {
        designCodeVersion: v3Only ? DESIGN_CODE_V3_VERSION : DESIGN_CODE_V2_VERSION,
        bundleVersion: bundleInfo.version ?? RENDERER_BUNDLE_VERSION,
        remotionVersion: bundleInfo.remotion_version ?? null,
        fonts: FONT_FAMILIES,
      },
    });

    fs.mkdirSync(outDir, { recursive: true });
    for (const name of fs.readdirSync(outDir)) {
      if (GENERATED_PNG_RE.test(name)) fs.rmSync(path.join(outDir, name), { force: true });
    }
    for (const record of records) {
      fs.copyFileSync(path.join(renderedDir, record.case.fileName), path.join(outDir, record.case.fileName));
    }
    fs.writeFileSync(path.join(outDir, 'manifest.json'), `${JSON.stringify(manifest, null, 2)}\n`, 'utf8');
    console.log(
      `reference frames: ${records.length} PNG, manifest.json; design-code ${manifest.design_code_version}, bundle ${manifest.bundle_version}`,
    );
    console.log(`output: ${outDir}`);
  } finally {
    if (browser) {
      await Promise.race([
        browser.close({ silent: true }).catch(() => undefined),
        new Promise((resolve) => setTimeout(resolve, 5000).unref?.()),
      ]);
    }
    try {
      fs.rmSync(tmpRoot, { recursive: true, force: true });
    } catch {
      // ignore cleanup errors
    }
  }
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.stack ?? error.message : String(error));
  process.exit(1);
});
