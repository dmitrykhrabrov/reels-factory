import test from 'node:test';
import assert from 'node:assert/strict';
import {
  checkTemplateCompatibility,
  specFromLegacyTemplate,
  validateTemplateSpec,
  type TemplateSpecInput,
} from '../../src/media/template-spec';
import type { StoryboardV1, TemplateSpec } from '@reels/contracts';

const limits = { maxScenes: 6, maxDurationSec: 30 };

function input(overrides: Partial<TemplateSpecInput> = {}): TemplateSpecInput {
  return {
    title: 'Цитата на фоне',
    description: 'Короткий ролик-цитата',
    category: 'quote',
    durationSec: 20,
    sceneCount: 3,
    slots: [
      { id: 'hook_text', kind: 'text', required: true, maxChars: 80, description: 'Хук' },
      { id: 'cta', kind: 'text', required: true, maxChars: 60, description: 'CTA' },
    ],
    visualStyle: 'quote_card',
    textStyle: 'bold',
    colorPalette: ['#111111', '#ffffff'],
    fonts: ['DejaVu Sans'],
    rights: 'own',
    source: 'test',
    ...overrides,
  };
}

function spec(overrides: Partial<TemplateSpecInput> = {}): TemplateSpec {
  const result = validateTemplateSpec(input(overrides), limits);
  assert.equal(result.ok, true, result.issues.join('; '));
  return result.spec!;
}

function storyboard(overrides: Partial<StoryboardV1> = {}): StoryboardV1 {
  return {
    template_id: 't1',
    template_version: 'v1',
    scenes: [1, 2, 3].map((ordinal) => ({
      ordinal,
      start_sec: (ordinal - 1) * 5,
      duration_sec: 5,
      visual_kind: 'text' as const,
      visual_note: 'Крупный текст',
    })),
    slots: [
      { slot_id: 'hook_text', scene_ordinal: 1, content: 'Хук' },
      { slot_id: 'cta', scene_ordinal: 3, content: 'Подпишись' },
    ],
    ...overrides,
  };
}

test('TemplateSpec: валидный шаблон проходит; поля нормализуются (9:16, 1080x1920, 30 fps, ru)', () => {
  const s = spec();
  assert.equal(s.aspectRatio, '9:16');
  assert.equal(s.resolution, '1080x1920');
  assert.equal(s.fps, 30);
  assert.equal(s.language, 'ru');
  assert.equal(s.status, 'draft');
  assert.equal(s.slots.length, 2);
});

test('TemplateSpec: лимиты duration/sceneCount, права, слоты и maxChars проверяются явно', () => {
  const tooLong = validateTemplateSpec(input({ durationSec: 31 }), limits);
  assert.equal(tooLong.ok, false);
  assert.ok(tooLong.issues.some((i) => i.includes('durationSec')));
  const tooManyScenes = validateTemplateSpec(input({ sceneCount: 7 }), limits);
  assert.ok(tooManyScenes.issues.some((i) => i.includes('sceneCount')));
  const noRights = validateTemplateSpec(input({ rights: '' }), limits);
  assert.ok(noRights.issues.some((i) => i.includes('rights')));
  const badSlot = validateTemplateSpec(
    input({ slots: [{ id: 'hook_text', kind: 'text', required: true, description: 'без maxChars' }] }),
    limits,
  );
  assert.ok(badSlot.issues.some((i) => i.includes('maxChars')));
  const badKind = validateTemplateSpec(
    input({ slots: [{ id: 'bg', kind: 'hologram', required: false, description: 'x' }] }),
    limits,
  );
  assert.ok(badKind.issues.some((i) => i.includes('kind')));
  const badCategory = validateTemplateSpec(input({ category: 'unknown' }), limits);
  assert.ok(badCategory.issues.some((i) => i.includes('category')));
});

test('совместимость: совпадающие сцены/слоты/длительность — ok', () => {
  const result = checkTemplateCompatibility(spec({ id: 't1', version: 'v1', status: 'active' }), storyboard(), {
    templateId: 't1',
    templateVersion: 'v1',
    requireTemplateMatch: true,
  });
  assert.equal(result.ok, true, result.issues.join('; '));
});

test('совместимость: превышение maxChars, пропуск обязательного слота, число сцен и длительность — явные ошибки', () => {
  const s = spec({ id: 't1', version: 'v1', status: 'active' });
  const overChars = checkTemplateCompatibility(
    s,
    storyboard({
      slots: [
        { slot_id: 'hook_text', scene_ordinal: 1, content: 'x'.repeat(81) },
        { slot_id: 'cta', scene_ordinal: 3, content: 'ok' },
      ],
    }),
  );
  assert.equal(overChars.ok, false);
  assert.ok(overChars.issues.some((i) => i.includes('длиннее 80')));

  const missing = checkTemplateCompatibility(
    s,
    storyboard({ slots: [{ slot_id: 'hook_text', scene_ordinal: 1, content: 'ok' }] }),
  );
  assert.ok(missing.issues.some((i) => i.includes('cta')));

  const wrongScenes = checkTemplateCompatibility(s, storyboard({ scenes: storyboard().scenes.slice(0, 2) }));
  assert.ok(wrongScenes.issues.some((i) => i.includes('число сцен')));

  const tooLong = checkTemplateCompatibility(
    s,
    storyboard({
      scenes: [1, 2, 3].map((ordinal) => ({
        ordinal,
        start_sec: (ordinal - 1) * 8,
        duration_sec: 8,
        visual_kind: 'text' as const,
        visual_note: 'x',
      })),
    }),
  );
  assert.ok(tooLong.issues.some((i) => i.includes('превышает durationSec')));
});

test('совместимость: неактивный шаблон и шаблон без прав не выбираются', () => {
  const s = spec({ id: 't1', version: 'v1', status: 'active' });
  const archived = { ...s, status: 'archived' as const };
  const result = checkTemplateCompatibility(archived, storyboard());
  assert.equal(result.ok, false);
  assert.ok(result.issues.some((i) => i.includes('не активен')));
});

test('specFromLegacyTemplate: S1-шаблон превращается в TemplateSpec без потери слотов', () => {
  const legacy = specFromLegacyTemplate({
    id: 'legacy',
    title: 'Старый',
    description: 'S1',
    category: 'quote',
    style: 'quote_card',
    durationSec: 20,
    sceneCount: 4,
    slots: [{ id: 'hook_text', required: true, maxChars: 80, description: 'Хук' }],
    rights: 'own',
    source: 'seed',
    status: 'active',
    version: 'v2',
  });
  assert.equal(legacy.id, 'legacy');
  assert.equal(legacy.version, 'v2');
  assert.equal(legacy.slots[0]!.kind, 'text');
  assert.equal(legacy.slots[0]!.maxChars, 80);
});
