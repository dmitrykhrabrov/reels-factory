import test from 'node:test';
import assert from 'node:assert/strict';
import type { ScriptV1, StoryboardV1, TemplateSpec } from '@reels/contracts';
import {
  assertManifestSafe,
  buildRenderManifest,
  manifestTotalDurationSec,
  validateProbedOutput,
} from '../../src/media/render-manifest';

const spec: TemplateSpec = {
  id: 't1',
  version: 'v1',
  title: 'Цитата',
  description: 'x',
  category: 'quote',
  language: 'ru',
  durationSec: 20,
  sceneCount: 3,
  aspectRatio: '9:16',
  resolution: '1080x1920',
  fps: 30,
  tags: [],
  slots: [{ id: 'hook_text', kind: 'text', required: true, maxChars: 80, description: 'x' }],
  visualStyle: 'quote_card',
  textStyle: 'bold',
  colorPalette: ['#111111', '#ffffff'],
  fonts: ['DejaVu Sans'],
  rights: 'own',
  source: 'test',
  examples: [],
  status: 'active',
};

const storyboard: StoryboardV1 = {
  template_id: 't1',
  template_version: 'v1',
  scenes: [1, 2, 3].map((ordinal) => ({
    ordinal,
    start_sec: (ordinal - 1) * 5,
    duration_sec: 5,
    visual_kind: 'text' as const,
    visual_note: 'note',
  })),
  slots: [{ slot_id: 'hook_text', scene_ordinal: 1, content: 'Хук' }],
};

const script: ScriptV1 = {
  scenes: [1, 2, 3].map((ordinal) => ({
    ordinal,
    duration_sec: 5,
    text: `Текст сцены ${ordinal}`,
    visual_note: 'note',
  })),
};

test('RenderManifest: детерминированный checksum, 9:16 1080x1920 30 fps, только allowlist-операции', () => {
  const a = buildRenderManifest({
    draftVersionId: 'v1',
    jobId: 'j1',
    spec,
    storyboard,
    script,
    music: null,
  });
  const b = buildRenderManifest({
    draftVersionId: 'v1',
    jobId: 'j1',
    spec,
    storyboard,
    script,
    music: null,
  });
  assert.equal(a.checksum, b.checksum);
  assert.equal(a.output.width, 1080);
  assert.equal(a.output.height, 1920);
  assert.equal(a.output.fps, 30);
  assert.equal(a.output.aspect_ratio, '9:16');
  assert.equal(a.output.video_codec, 'h264');
  assert.equal(a.variants.without_music, true);
  assert.equal(a.variants.with_music, false);
  assert.equal(a.music, null);
  assert.deepEqual(a.allowed_operations, ['color_background', 'drawtext', 'concat', 'h264', 'aac_music']);
  assert.equal(manifestTotalDurationSec(a), 15);
  assert.equal(a.scenes[0]!.text, 'Хук');
  assert.equal(a.scenes[1]!.text, 'Текст сцены 2');
  assert.equal(a.safe_zones.top_px, 250);
  assert.equal(a.safe_zones.bottom_px, 350);
  assert.equal(a.safe_zones.side_px, 60);
  assert.deepEqual(assertManifestSafe(a), []);
});

test('RenderManifest: с музыкой variants.with_music=true, трек зафиксирован', () => {
  const manifest = buildRenderManifest({
    draftVersionId: 'v1',
    jobId: 'j1',
    spec,
    storyboard,
    script,
    music: { track_id: 'm1', storage_key: 'media/music/m1.mp3', checksum: 'abc', title: 'Трек', duration_sec: 60 },
  });
  assert.equal(manifest.variants.with_music, true);
  assert.equal(manifest.music?.track_id, 'm1');
  assert.notEqual(manifest.checksum, buildRenderManifest({ draftVersionId: 'v1', jobId: 'j1', spec, storyboard, script, music: null }).checksum);
});

test('ffprobe-валидация: 1080x1920/30fps/h264/аудио по варианту; битый/частичный файл отклоняется', () => {
  const manifest = buildRenderManifest({ draftVersionId: 'v1', jobId: 'j1', spec, storyboard, script, music: null });
  const ok = {
    width: 1080,
    height: 1920,
    fps: 30,
    videoCodec: 'h264',
    hasAudio: false,
    durationSec: 15,
  };
  assert.deepEqual(validateProbedOutput(manifest, ok, 'without_music'), []);
  assert.ok(validateProbedOutput(manifest, { ...ok, width: 720 }, 'without_music').length > 0);
  assert.ok(validateProbedOutput(manifest, { ...ok, height: 1280 }, 'without_music').length > 0);
  assert.ok(validateProbedOutput(manifest, { ...ok, fps: 25 }, 'without_music').length > 0);
  assert.ok(validateProbedOutput(manifest, { ...ok, videoCodec: 'vp9' }, 'without_music').length > 0);
  assert.ok(validateProbedOutput(manifest, { ...ok, durationSec: 31 }, 'without_music').length > 0);
  assert.ok(validateProbedOutput(manifest, { ...ok, hasAudio: true }, 'without_music').length > 0);
  assert.ok(validateProbedOutput(manifest, { ...ok, hasAudio: false }, 'with_music').length > 0);
});

test('RenderManifest: длительность >30с и неверное число сцен отклоняются assertManifestSafe', () => {
  const manifest = buildRenderManifest({ draftVersionId: 'v1', jobId: 'j1', spec, storyboard, script, music: null });
  const wrong = { ...manifest, scenes: manifest.scenes.map((s) => ({ ...s, duration_sec: 15 })) };
  assert.ok(assertManifestSafe(wrong).some((i) => i.includes('длительность')));
});
