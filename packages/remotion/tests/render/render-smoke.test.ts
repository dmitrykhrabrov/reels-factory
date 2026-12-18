import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { RenderManifestV2 } from '@reels/contracts';
import { renderRemotionVideo } from '../../src/engine/render';
import { buildCompositionProps } from '../../src/props';
import type { RenderMediaFileInput } from '../../src/types';
import {
  AUTHOR_VIDEO_FILE,
  MEME_FILE,
  PHOTO_FILES,
  authorIntroManifest,
  memeCaptionManifest,
  photoSlideshowManifest,
  quoteCardManifest,
} from '../support/fixtures';

/**
 * Реальная проверка коротких композиций: фиксированный бандл + Chrome Headless
 * Shell + локальные медиа, затем ffprobe. Не подменяется макетом/ffmpeg-рендером.
 * Запуск: REMOTION_BUNDLE_DIR=... REMOTION_CHROMIUM_PATH=... pnpm --filter @reels/remotion test:render.
 * Без бандла/браузера/ffmpeg тест честно пропускается (CI должен задать окружение).
 */

const packageRoot = path.resolve(__dirname, '..', '..', '..');
const repoRoot = path.resolve(packageRoot, '..', '..');
const ffmpegPath = process.env.FFMPEG_PATH || 'ffmpeg';
const ffprobePath = process.env.FFPROBE_PATH || 'ffprobe';

function findChrome(): string | null {
  const configured = process.env.REMOTION_CHROMIUM_PATH;
  if (configured && fs.existsSync(configured)) return configured;
  const base = path.join(repoRoot, 'node_modules', '.remotion', 'chrome-headless-shell');
  if (!fs.existsSync(base)) return null;
  const entries = fs.readdirSync(base, { recursive: true }) as string[];
  for (const entry of entries) {
    const candidate = path.join(base, entry);
    const name = path.basename(candidate).toLowerCase();
    if ((name === 'chrome-headless-shell.exe' || name === 'chrome-headless-shell' || name === 'chrome-headless-shell-linux64') && fs.statSync(candidate).isFile()) {
      return candidate;
    }
  }
  return null;
}

function runFfmpeg(args: string[]): void {
  const result = spawnSync(ffmpegPath, ['-y', ...args], { stdio: 'ignore', windowsHide: true });
  if (result.error || result.status !== 0) {
    throw new Error(`ffmpeg не смог подготовить тестовое медиа: ${result.error?.message ?? `code ${String(result.status)}`}`);
  }
}

function sha256File(filePath: string): string {
  return createHash('sha256').update(fs.readFileSync(filePath)).digest('hex');
}

function probe(filePath: string): {
  width: number | null;
  height: number | null;
  fps: number | null;
  codec: string | null;
  hasAudio: boolean;
  duration: number | null;
} {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'reels-probe-'));
  const out = path.join(dir, 'probe.json');
  const fd = fs.openSync(out, 'w');
  const result = spawnSync(
    ffprobePath,
    ['-v', 'error', '-print_format', 'json', '-show_format', '-show_streams', filePath],
    { stdio: ['ignore', fd, 'ignore'], windowsHide: true },
  );
  fs.closeSync(fd);
  try {
    if (result.error || result.status !== 0) throw new Error('ffprobe не смог прочитать результат');
    const parsed = JSON.parse(fs.readFileSync(out, 'utf8')) as {
      format?: { duration?: string };
      streams?: Array<{ codec_type?: string; codec_name?: string; width?: number; height?: number; r_frame_rate?: string }>;
    };
    const streams = parsed.streams ?? [];
    const video = streams.find((stream) => stream.codec_type === 'video');
    const audio = streams.find((stream) => stream.codec_type === 'audio');
    const [num, den] = (video?.r_frame_rate ?? '0/1').split('/');
    const fps = Number(num) / (den ? Number(den) : 1);
    const duration = Number(parsed.format?.duration);
    return {
      width: typeof video?.width === 'number' ? video.width : null,
      height: typeof video?.height === 'number' ? video.height : null,
      fps: Number.isFinite(fps) ? Math.round(fps * 1000) / 1000 : null,
      codec: typeof video?.codec_name === 'string' ? video.codec_name : null,
      hasAudio: Boolean(audio),
      duration: Number.isFinite(duration) ? duration : null,
    };
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

interface SmokeCase {
  name: string;
  manifest: RenderManifestV2;
  media: RenderMediaFileInput[];
  expectedDurationSec: number;
}

function actualize(
  manifest: RenderManifestV2,
  fixtureMedia: RenderMediaFileInput[],
  paths: Map<string, string>,
): { manifest: RenderManifestV2; media: RenderMediaFileInput[] } {
  const actual = fixtureMedia.map((file) => ({
    ...file,
    file_path: paths.get(file.asset_id)!,
    checksum: sha256File(paths.get(file.asset_id)!),
  }));
  const checksums = new Map(actual.map((file) => [file.asset_id, file.checksum]));
  const updated: RenderManifestV2 = {
    ...manifest,
    scenes: manifest.scenes.map((scene) => ({
      ...scene,
      media: scene.media.map((ref) => ({ ...ref, checksum: checksums.get(ref.asset_id) ?? ref.checksum })),
    })),
  };
  return { manifest: updated, media: actual };
}

test('реальный короткий Remotion-рендер: 4 композиции, 1080×1920 30 fps H.264, без аудио', async (t) => {
  const bundleDir = process.env.REMOTION_BUNDLE_DIR || path.join(packageRoot, 'dist', 'bundle');
  const chromiumPath = findChrome();
  // В CI отсутствие бандла/браузера/ffmpeg — провал, а не тихий skip.
  const skipOrFail = (reason: string): void => {
    if (process.env.CI === 'true') assert.fail(`Remotion smoke в CI: ${reason}`);
    t.skip(reason);
  };
  if (!fs.existsSync(path.join(bundleDir, 'index.html'))) {
    skipOrFail(`Remotion-бандл не собран: ${bundleDir}`);
    return;
  }
  if (!chromiumPath) {
    skipOrFail('Chrome Headless Shell не найден (REMOTION_CHROMIUM_PATH/node_modules/.remotion)');
    return;
  }
  const ffmpegCheck = spawnSync(ffmpegPath, ['-version'], { stdio: 'ignore', windowsHide: true });
  const ffprobeCheck = spawnSync(ffprobePath, ['-version'], { stdio: 'ignore', windowsHide: true });
  if (ffmpegCheck.error || ffmpegCheck.status !== 0 || ffprobeCheck.error || ffprobeCheck.status !== 0) {
    skipOrFail('ffmpeg/ffprobe недоступны для подготовки и проверки тестового медиа');
    return;
  }

  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'reels-remotion-smoke-'));
  try {
    const photoPaths = [1, 2, 3].map((index) => path.join(tmp, `photo-${index}.png`));
    for (const [index, filePath] of photoPaths.entries()) {
      runFfmpeg(['-f', 'lavfi', '-i', `color=c=${['red', 'green', 'blue'][index]}:s=640x960`, '-frames:v', '1', filePath]);
    }
    const memePath = path.join(tmp, 'meme.png');
    runFfmpeg(['-f', 'lavfi', '-i', 'color=c=orange:s=640x960', '-frames:v', '1', memePath]);
    const authorVideoPath = path.join(tmp, 'author-video.mp4');
    runFfmpeg([
      '-f',
      'lavfi',
      '-i',
      'color=c=purple:s=320x568:d=2:r=30',
      '-c:v',
      'libx264',
      '-preset',
      'ultrafast',
      '-pix_fmt',
      'yuv420p',
      '-an',
      authorVideoPath,
    ]);

    const photoPathsById = new Map(PHOTO_FILES.map((file, index) => [file.asset_id, photoPaths[index]!]));
    const memePaths = new Map([[MEME_FILE.asset_id, memePath]]);
    const authorPaths = new Map([
      [AUTHOR_VIDEO_FILE.asset_id, authorVideoPath],
      [MEME_FILE.asset_id, memePath],
    ]);

    const quote = quoteCardManifest();
    const photo = photoSlideshowManifest();
    const meme = memeCaptionManifest();
    const author = authorIntroManifest();
    const photoActual = actualize(photo.manifest, photo.media, photoPathsById);
    const memeActual = actualize(meme.manifest, meme.media, memePaths);
    const authorActual = actualize(author.manifest, author.media, authorPaths);

    const cases: SmokeCase[] = [
      { name: 'quote_card', manifest: quote.manifest, media: [], expectedDurationSec: 4 },
      { name: 'photo_slideshow', manifest: photoActual.manifest, media: photoActual.media, expectedDurationSec: 4 },
      { name: 'meme_caption', manifest: memeActual.manifest, media: memeActual.media, expectedDurationSec: 3 },
      { name: 'author_intro_memes', manifest: authorActual.manifest, media: authorActual.media, expectedDurationSec: 3 },
    ];

    // props собираются до Chromium — отдельно убеждаемся, что ни один тип не падает.
    for (const item of cases) {
      buildCompositionProps(item.manifest, item.media);
    }

    for (const item of cases) {
      const workDir = path.join(tmp, `work-${item.name}`);
      const outputFile = path.join(tmp, `${item.name}.mp4`);
      await renderRemotionVideo({
        manifest: item.manifest,
        media: item.media,
        workDir,
        outputFile,
        timeoutMs: 180_000,
        traceId: `smoke-${item.name}`,
        bundleDir,
        chromiumPath,
        fontsDir: process.env.REMOTION_FONTS_DIR || null,
        concurrency: 1,
        disableSandbox: process.env.REMOTION_DISABLE_SANDBOX === 'true',
      });
      assert.ok(fs.existsSync(outputFile), `${item.name}: файл не создан`);
      assert.ok(fs.statSync(outputFile).size > 10_000, `${item.name}: подозрительно маленький файл`);
      const info = probe(outputFile);
      assert.equal(info.width, 1080, `${item.name}: ширина`);
      assert.equal(info.height, 1920, `${item.name}: высота`);
      assert.ok(info.fps !== null && Math.abs(info.fps - 30) < 0.05, `${item.name}: fps ${String(info.fps)}`);
      assert.equal(info.codec, 'h264', `${item.name}: кодек`);
      assert.equal(info.hasAudio, false, `${item.name}: without_music не должен содержать аудио`);
      assert.ok(
        info.duration !== null && Math.abs(info.duration - item.expectedDurationSec) <= 0.5,
        `${item.name}: длительность ${String(info.duration)} ≠ ${item.expectedDurationSec}`,
      );
      // Временный serve-каталог движка удаляется в finally.
      assert.equal(fs.existsSync(path.join(workDir, 'remotion-serve')), false, `${item.name}: serve-каталог не очищен`);
    }
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});
