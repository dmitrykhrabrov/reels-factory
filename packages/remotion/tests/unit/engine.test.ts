import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DESIGN_CODE_VERSION, RENDERER_BUNDLE_VERSION, type RenderManifestV2 } from '@reels/contracts';
import { RemotionRenderError, formatRemotionErrorDetail, renderRemotionVideo } from '../../src/engine/render';
import { quoteCardManifest } from '../support/fixtures';

function makeBundle(version: string = RENDERER_BUNDLE_VERSION): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'reels-remotion-bundle-'));
  fs.writeFileSync(path.join(dir, 'index.html'), '<!doctype html><html></html>', 'utf8');
  fs.writeFileSync(
    path.join(dir, 'bundle-info.json'),
    JSON.stringify({ schema_version: 'remotion-bundle.v1', version, design_code_version: DESIGN_CODE_VERSION }),
    'utf8',
  );
  return dir;
}

function makeDummyChromium(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'reels-remotion-chrome-'));
  const file = path.join(dir, process.platform === 'win32' ? 'chrome-headless-shell.exe' : 'chrome-headless-shell');
  fs.writeFileSync(file, 'dummy', 'utf8');
  return file;
}

function baseOptions(overrides: Partial<Parameters<typeof renderRemotionVideo>[0]> = {}) {
  const { manifest } = quoteCardManifest();
  return {
    manifest,
    media: [],
    workDir: fs.mkdtempSync(path.join(os.tmpdir(), 'reels-remotion-work-')),
    outputFile: path.join(os.tmpdir(), `reels-remotion-out-${process.pid}.mp4`),
    timeoutMs: 5000,
    traceId: 'unit-test',
    bundleDir: makeBundle(),
    chromiumPath: makeDummyChromium(),
    fontsDir: null,
    concurrency: 1,
    disableSandbox: false,
    ...overrides,
  };
}

test('движок: без REMOTION_BUNDLE_DIR — RENDER_FAILED до Chromium', async () => {
  const options = baseOptions({ bundleDir: null });
  await assert.rejects(
    () => renderRemotionVideo(options),
    (error: unknown) => error instanceof RemotionRenderError && error.code === 'RENDER_FAILED' && /REMOTION_BUNDLE_DIR/.test(error.message),
  );
});

test('движок: версия бандла/дизайн-кода сверяется с манифестом', async () => {
  const options = baseOptions({ bundleDir: makeBundle('composition-bundle.v999') });
  await assert.rejects(
    () => renderRemotionVideo(options),
    (error: unknown) => error instanceof RemotionRenderError && error.code === 'MANIFEST_INVALID',
  );
});

test('движок: без REMOTION_CHROMIUM_PATH — явная ошибка, без запуска браузера', async () => {
  const options = baseOptions({ chromiumPath: null });
  await assert.rejects(
    () => renderRemotionVideo(options),
    (error: unknown) => error instanceof RemotionRenderError && error.code === 'RENDER_FAILED' && /REMOTION_CHROMIUM_PATH/.test(error.message),
  );
});

test('движок: отсутствие шрифтов кириллицы в бандле — RENDER_FAILED до запуска Chromium', async () => {
  const options = baseOptions();
  await assert.rejects(
    () => renderRemotionVideo(options),
    (error: unknown) => error instanceof RemotionRenderError && error.code === 'RENDER_FAILED' && /шрифт/i.test(error.message),
  );
});

test('движок: невалидный composition_type отклоняется до Chromium', async () => {
  const options = baseOptions();
  options.manifest = { ...options.manifest, composition_type: 'list_points' } as unknown as RenderManifestV2;
  await assert.rejects(
    () => renderRemotionVideo(options),
    (error: unknown) => {
      const code = (error as { code?: string }).code;
      return code === 'COMPOSITION_UNSUPPORTED';
    },
  );
});

test('диагностика ffmpeg: сохраняется хвост причины, а не только баннер', () => {
  const banner = `ffmpeg version n7.1 Copyright (c) 2000-2024\nconfiguration: ${'--enable-x '.repeat(300)}\n`;
  const cause = '[libx264 @ 0000] Error while opening encoder: Invalid argument\nConversion failed!';
  const detail = formatRemotionErrorDetail(new Error(`${banner}${'x'.repeat(3000)}\n${cause}`));
  assert.ok(detail.endsWith(cause), 'хвост с реальной причиной должен быть в конце');
  assert.ok(!detail.startsWith('ffmpeg version'), 'баннер не должен быть в начале диагностики');
  assert.ok(detail.split('\n--- последние ')[0]!.includes('Conversion failed!'), 'короткий хвост (для error_message) содержит причину');
  assert.ok(detail.includes('последние 4000 символов'), 'полный хвост 4000 символов сохраняется');
});

test('диагностика ffmpeg: stderr из ошибки execa/ffmpeg не теряется', () => {
  const stderr = `configuration: ${'y'.repeat(5000)}\n[mov,mp4 @ 1] moov atom not found`;
  const error = Object.assign(new Error('Command failed with exit code 1: ffmpeg'), {
    stderr,
    stdout: 'stdout noise, который не должен вытеснять stderr',
  });
  const detail = formatRemotionErrorDetail(error);
  assert.ok(detail.includes('moov atom not found'));
  assert.ok(detail.endsWith('moov atom not found'), 'хвост stderr важнее stdout');
  assert.ok(!detail.includes('y'.repeat(5000)), 'старый баннер за пределами хвоста не тащим');
});
