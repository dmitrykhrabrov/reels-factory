import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DESIGN_CODE_V1,
  TEXT_ZONE_SPECS,
  measureTextWidthPx,
  type StoryboardV1,
  type TemplateSpec,
} from '@reels/contracts';
import {
  buildLegacyDrawtextFilter,
  layoutLegacySceneText,
  legacyTextRoleForCategory,
} from '../../src/media/legacy-text-layout';
import { ManifestBuildError, buildRenderManifest } from '../../src/media/render-manifest';

/** Длинный v1-текст: кириллица, длинное слово и перенос по пиксельной ширине. */
const LONG_V1_TEXT =
  'Суперкалифрагилистикэкспиалидоция — длинное слово и перенос по ширине зоны.';
/** Текст, который не помещается даже на минимальном шрифте (TEXT_OVERFLOW). */
const OVERFLOW_V1_TEXT =
  'Просить о помощи — не слабость. Суперкалифрагилистикэкспиалидоция помогает понять, что перенос по пиксельной ширине сохраняет все слова и знаки без обрезки.';

function compact(text: string): string {
  return text.replace(/\s+/g, '');
}

test('legacy v1: роль/зона детерминированно выбирается по категории шаблона', () => {
  assert.equal(legacyTextRoleForCategory('quote'), 'quote');
  assert.equal(legacyTextRoleForCategory('quote_micro'), 'quote');
  assert.equal(legacyTextRoleForCategory('meme'), 'main');
  assert.equal(legacyTextRoleForCategory('author_face'), 'main');
  assert.equal(legacyTextRoleForCategory('listicle_3'), 'main');
  assert.equal(legacyTextRoleForCategory(undefined), 'main');
  assert.equal(layoutLegacySceneText({ text: LONG_V1_TEXT, category: 'quote' }).role, 'quote');
  assert.equal(layoutLegacySceneText({ text: LONG_V1_TEXT, category: 'listicle_3' }).role, 'main');
});

test('legacy v1: длинный текст/кириллица/длинное слово переносятся по ширине без обрезки и вне safe zones', () => {
  const layout = layoutLegacySceneText({ text: LONG_V1_TEXT, category: 'quote' });
  const zone = TEXT_ZONE_SPECS.quote;
  assert.equal(layout.fits, true);
  assert.equal(layout.overflow, false);
  assert.ok(layout.lines.length > 1, 'текст должен переноситься на несколько строк');
  assert.ok(layout.lines.length <= zone.maxLines);
  assert.ok(layout.fontSizePx >= zone.fontSizeLowerBoundPx);
  assert.ok(layout.fontSizePx <= zone.fontSizeMaxPx);
  assert.equal(layout.maxWidthPx, zone.width - 2 * DESIGN_CODE_V1.platePaddingPx);
  // Ни одного потерянного символа (кириллица/ё/пунктуация/длинное слово).
  assert.equal(compact(layout.lines.join('')), compact(LONG_V1_TEXT));
  for (const line of layout.lines) {
    const width = measureTextWidthPx(line, {
      fontFamily: layout.fontFamily,
      fontSizePx: layout.fontSizePx,
      fontWeight: layout.fontWeight,
    });
    assert.ok(width <= layout.maxWidthPx + 0.01, `строка шире зоны: ${JSON.stringify(line)} (${width})`);
  }
  // Блок и его вертикальное центрирование внутри зоны роли/контентной области.
  assert.ok(layout.blockHeightPx <= zone.height + 0.001);
  assert.ok(layout.topPx >= zone.y);
  assert.ok(layout.topPx + layout.blockHeightPx <= zone.y + zone.height + 0.001);
  assert.ok(layout.topPx >= DESIGN_CODE_V1.safeZones.top);
  assert.ok(layout.topPx + layout.blockHeightPx <= 1920 - DESIGN_CODE_V1.safeZones.bottom);
  assert.equal(layout.plate.color, DESIGN_CODE_V1.plate.color);
  assert.equal(layout.plate.opacity, DESIGN_CODE_V1.plate.opacity);
  assert.equal(layout.plate.paddingPx, DESIGN_CODE_V1.platePaddingPx);
});

test('legacy v1: длинное слово без пробелов переносится по символам и сохраняется целиком', () => {
  const longWord = 'Суперкалифрагилистикэкспиалидоция';
  const layout = layoutLegacySceneText({ text: longWord, category: 'meme' });
  assert.equal(layout.role, 'main');
  assert.equal(layout.fits, true);
  assert.ok(layout.lines.length > 1);
  assert.equal(layout.lines.join(''), longWord);
  for (const line of layout.lines) {
    const width = measureTextWidthPx(line, {
      fontFamily: layout.fontFamily,
      fontSizePx: layout.fontSizePx,
      fontWeight: layout.fontWeight,
    });
    assert.ok(width <= layout.maxWidthPx + 0.01);
  }
});

test('legacy v1: невместимый текст даёт TEXT_OVERFLOW-раскладку без молчаливой обрезки', () => {
  const layout = layoutLegacySceneText({ text: OVERFLOW_V1_TEXT, category: 'quote' });
  assert.equal(layout.fits, false);
  assert.equal(layout.overflow, true);
  assert.equal(layout.fontSizePx, TEXT_ZONE_SPECS.quote.fontSizeLowerBoundPx);
  assert.ok(layout.lines.length > TEXT_ZONE_SPECS.quote.maxLines);
  // Даже в ошибке layout содержит весь текст, а не обрезанный фрагмент.
  assert.equal(compact(layout.lines.join('')), compact(OVERFLOW_V1_TEXT));

  const glyphs = layoutLegacySceneText({ text: 'Текст 😀', category: 'quote' });
  assert.ok(glyphs.unsupportedGlyphs.length > 0);
  assert.equal(glyphs.fits, false);
});

test('legacy v1: drawtext получает готовые строки, размер/интерлиньяж/зону и подложку design-code', () => {
  const layout = layoutLegacySceneText({ text: LONG_V1_TEXT, category: 'quote' });
  const zone = TEXT_ZONE_SPECS.quote;
  const filter = buildLegacyDrawtextFilter({
    layout,
    textFile: 'C:\\tmp\\scene-1.txt',
    fontFile: 'C:/fonts/DejaVuSans.ttf',
  });
  assert.ok(filter.includes('fontfile='));
  assert.ok(filter.includes('textfile='));
  assert.ok(filter.includes('expansion=none'));
  assert.ok(filter.includes('fontcolor=white'));
  assert.ok(filter.includes(`fontsize=${layout.fontSizePx}`));
  assert.ok(filter.includes(`line_spacing=${layout.lineSpacingPx}`));
  assert.ok(filter.includes('x=(w-text_w)/2'));
  assert.ok(filter.includes(`y=${zone.y}+(${zone.height}-text_h)/2`));
  assert.ok(filter.includes('box=1'));
  assert.ok(filter.includes('boxcolor=black@0.72'));
  assert.ok(filter.includes('boxborderw=24'));
  assert.ok(!filter.includes('fontsize=64'), 'старый фиксированный 64px не должен использоваться');
  assert.ok(!filter.includes('y=(h-text_h)/2'), 'старое центрирование по всему кадру вне safe zones не должно использоваться');

  const fallback = buildLegacyDrawtextFilter({
    layout: layoutLegacySceneText({ text: 'Короткая цитата', category: 'quote' }),
    textFile: 'C:\\tmp\\scene-2.txt',
    fontFile: null,
  });
  assert.ok(fallback.includes('font=Sans:'));
  assert.ok(fallback.includes(`y=${zone.y}+(${zone.height}-text_h)/2`));
});

test('legacy v1: buildRenderManifest проверяет раскладку до очереди, но не меняет схему v1', () => {
  const spec: TemplateSpec = {
    id: 't1',
    version: 'v1',
    title: 'Legacy v1',
    description: 'x',
    category: 'quote',
    language: 'ru',
    durationSec: 3,
    sceneCount: 3,
    aspectRatio: '9:16',
    resolution: '1080x1920',
    fps: 30,
    tags: [],
    slots: [{ id: 'hook_text', kind: 'text', required: true, maxChars: 500, description: 'x' }],
    visualStyle: 'quote_card',
    textStyle: 'bold',
    colorPalette: ['#111111', '#ffffff'],
    fonts: ['DejaVu Sans'],
    rights: 'own',
    source: 'test',
    examples: [],
    status: 'active',
  };
  const storyboard = (content: string): StoryboardV1 => ({
    template_id: 't1',
    template_version: 'v1',
    scenes: [1, 2, 3].map((ordinal) => ({
      ordinal,
      start_sec: (ordinal - 1) * 1,
      duration_sec: 1,
      visual_kind: 'text' as const,
      visual_note: 'note',
    })),
    slots: [{ slot_id: 'hook_text', scene_ordinal: 1, content }],
  });

  const manifest = buildRenderManifest({
    draftVersionId: 'dv-1',
    jobId: 'job-1',
    spec,
    storyboard: storyboard(LONG_V1_TEXT),
    script: null,
    music: null,
  });
  assert.equal(manifest.schema_version, 'render-manifest.v1');
  assert.equal(manifest.scenes[0]!.text, LONG_V1_TEXT);
  assert.equal('layout' in manifest.scenes[0]!, false, 'v1-схема не расширяется layout-полем');
  assert.match(manifest.checksum, /^[0-9a-f]{64}$/);

  assert.throws(
    () =>
      buildRenderManifest({
        draftVersionId: 'dv-1',
        jobId: 'job-1',
        spec,
        storyboard: storyboard(OVERFLOW_V1_TEXT),
        script: null,
        music: null,
      }),
    (error: unknown) =>
      error instanceof ManifestBuildError && error.code === 'TEXT_OVERFLOW' && error.sceneOrdinal === 1,
  );
});
