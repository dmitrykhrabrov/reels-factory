import test from 'node:test';
import assert from 'node:assert/strict';
import {
  ALLOWED_FONT_FAMILIES,
  CANVAS,
  COMPOSITION_TYPES,
  CONTENT_AREA,
  DESIGN_CODE_V1,
  DESIGN_CODE_VERSION,
  SAFE_ZONES,
  TEXT_ZONE_SPECS,
  TRANSITION_DURATION_RANGES,
  compositionTypeForLegacy,
  contrastRatio,
  isAllowedFont,
  isPlateContrastSufficient,
  isTransitionDurationValid,
  layoutText,
  measureTextWidthPx,
  plateWorstCaseContrast,
  resolveMediaTextColor,
  resolveTextColor,
  wrapTextByPixels,
} from '@reels/contracts';

test('design-code.v1: canvas/safe zones/зоны/шкала/лимиты зафиксированы по TZ §2', () => {
  assert.equal(DESIGN_CODE_VERSION, 'design-code.v1');
  assert.deepEqual(CANVAS, { width: 1080, height: 1920, fps: 30 });
  assert.deepEqual(SAFE_ZONES, { top: 250, bottom: 350, side: 60 });
  assert.deepEqual(CONTENT_AREA, { x: 60, y: 250, width: 960, height: 1320 });
  assert.equal(DESIGN_CODE_V1.minScenes, 3);
  assert.equal(DESIGN_CODE_V1.maxScenes, 6);
  assert.equal(DESIGN_CODE_V1.maxDurationSec, 30);
  assert.equal(DESIGN_CODE_V1.minFontPx, 42);
  assert.equal(DESIGN_CODE_V1.contrastMin, 4.5);
  assert.equal(DESIGN_CODE_V1.maxFontsPerVideo, 2);
  assert.equal(DESIGN_CODE_V1.paletteMinColors, 2);
  assert.equal(DESIGN_CODE_V1.paletteMaxColors, 3);
  assert.equal(DESIGN_CODE_V1.gridPx, 8);
  assert.equal(DESIGN_CODE_V1.platePaddingPx, 24);
  assert.equal(DESIGN_CODE_V1.zoneGapPx, 40);
  assert.deepEqual([...COMPOSITION_TYPES], [
    'photo_slideshow',
    'meme_caption',
    'author_intro_memes',
    'quote_card',
  ]);
  // Зоны не пересекаются, зазор 40 px, все внутри контентной области.
  const hook = TEXT_ZONE_SPECS.hook;
  const main = TEXT_ZONE_SPECS.main;
  const caption = TEXT_ZONE_SPECS.caption;
  const cta = TEXT_ZONE_SPECS.cta;
  assert.equal(hook.y, 250);
  assert.equal(hook.y + hook.height + 40, main.y);
  assert.equal(main.y, 600);
  assert.equal(main.y + main.height + 40, caption.y);
  assert.equal(caption.y, 1200);
  assert.equal(caption.y + caption.height + 40, cta.y);
  assert.equal(cta.y + cta.height, 1570);
  for (const zone of Object.values(TEXT_ZONE_SPECS)) {
    assert.equal(zone.x, 60);
    assert.equal(zone.width, 960);
    assert.ok(zone.y >= SAFE_ZONES.top && zone.y + zone.height <= 1920 - SAFE_ZONES.bottom);
    assert.ok(zone.fontSizeLowerBoundPx >= DESIGN_CODE_V1.minFontPx);
  }
  assert.equal(TEXT_ZONE_SPECS.quote.maxLines, 4);
  assert.equal(TEXT_ZONE_SPECS.quote.fontSizeMinPx, 64);
  assert.equal(TEXT_ZONE_SPECS.quote.fontSizeMaxPx, 88);
  assert.equal(TEXT_ZONE_SPECS.hook.maxLines, 2);
  assert.equal(TEXT_ZONE_SPECS.cta.maxLines, 2);
});

test('design-code: allowlist шрифтов с кириллицей и допустимые переходы', () => {
  assert.deepEqual([...ALLOWED_FONT_FAMILIES], ['DejaVu Sans', 'Liberation Sans']);
  assert.equal(isAllowedFont('DejaVu Sans'), true);
  assert.equal(isAllowedFont('Liberation Sans'), true);
  assert.equal(isAllowedFont('Arial'), false);
  assert.deepEqual(Object.keys(TRANSITION_DURATION_RANGES).sort(), ['cut', 'fade', 'slide', 'wipe', 'zoom']);
  assert.equal(isTransitionDurationValid('cut', 0), true);
  assert.equal(isTransitionDurationValid('cut', 0.1), false);
  assert.equal(isTransitionDurationValid('fade', 0.2), true);
  assert.equal(isTransitionDurationValid('fade', 0.5), true);
  assert.equal(isTransitionDurationValid('fade', 0.6), false);
  assert.equal(isTransitionDurationValid('slide', 0.25), true);
  assert.equal(isTransitionDurationValid('wipe', 0.5), true);
  assert.equal(isTransitionDurationValid('zoom', 0.8), true);
  assert.equal(isTransitionDurationValid('zoom', 0.2), false);
});

test('design-code: перенос по пиксельной ширине, кириллица, длинные слова, без потери символов', () => {
  const options = { fontFamily: 'DejaVu Sans', fontSizePx: 80, fontWeight: 700 };
  const lines = wrapTextByPixels('Просить о помощи — не слабость', 960, options);
  assert.ok(lines.length >= 1);
  assert.equal(lines.join(' ').replace(/\s+/g, ' '), 'Просить о помощи — не слабость');
  // Длинное слово переносится по символам; сумма кусков равна исходному слову.
  const longWord = 'Суперкалифрагилистикэкспиалидоция';
  const chunks = wrapTextByPixels(longWord, 300, options);
  assert.ok(chunks.length > 1);
  assert.equal(chunks.join(''), longWord);
  for (const chunk of chunks) {
    assert.ok(chunk.length > 0);
  }
  // ё/Ё и типографские знаки не теряются.
  const yo = wrapTextByPixels('Всё ещё ёжик: «да» — нет!', 960, options);
  assert.equal(yo.join(' '), 'Всё ещё ёжик: «да» — нет!');
});

test('design-code: автоуменьшение до нижнего предела, TEXT_OVERFLOW без обрезки', () => {
  const shortLayout = layoutText({
    text: 'Короткий хук',
    role: 'hook',
    fontFamily: 'DejaVu Sans',
  });
  assert.equal(shortLayout.fits, true);
  assert.equal(shortLayout.overflow, false);
  assert.equal(shortLayout.fontSizePx, TEXT_ZONE_SPECS.hook.fontSizeMaxPx);
  assert.ok(shortLayout.lines.length <= 2);

  const long = 'Этот текст никак не помещается в две строки зоны даже на минимальном допустимом шрифте и должен дать явную ошибку';
  const overflow = layoutText({
    text: long,
    role: 'hook',
    fontFamily: 'DejaVu Sans',
  });
  assert.equal(overflow.fits, false);
  assert.equal(overflow.overflow, true);
  assert.ok(overflow.fontSizePx >= DESIGN_CODE_V1.minFontPx);
  assert.ok(overflow.fontSizePx <= TEXT_ZONE_SPECS.hook.fontSizeMaxPx);

  const captionOverflow = layoutText({
    text: 'Этот текст слишком длинный для нижней подписи: он не помещается в две строки на минимальном шрифте и не должен обрезаться молча',
    role: 'caption',
    fontFamily: 'DejaVu Sans',
  });
  assert.equal(captionOverflow.fontSizePx, TEXT_ZONE_SPECS.caption.fontSizeLowerBoundPx);
  assert.equal(captionOverflow.fits, false);

  const emoji = layoutText({
    text: 'Текст 😀',
    role: 'main',
    fontFamily: 'DejaVu Sans',
  });
  assert.ok(emoji.unsupportedGlyphs.length > 0);
  assert.equal(emoji.fits, false);
});

test('design-code: контраст ≥4.5:1, подложка/скрим и выбор цвета текста', () => {
  assert.equal(contrastRatio('#ffffff', '#000000'), 21);
  assert.ok(contrastRatio('#ffffff', '#111111') >= 4.5);
  assert.equal(resolveTextColor('#111111', ['#111111', '#ffffff', '#ffb703']), '#ffffff');
  assert.equal(resolveTextColor('#111111', ['#222222', '#333333']), null);
  assert.equal(isPlateContrastSufficient(), true);
  assert.ok(plateWorstCaseContrast('#ffffff') >= 4.5);
  assert.ok(resolveMediaTextColor(['#111111', '#ffffff', '#ffb703']) !== null);
  assert.equal(resolveMediaTextColor(['#222222']), null);
});

test('design-code D-12: реальные метрики DejaVu Sans Bold не занижают кириллицу; переполнение — TEXT_OVERFLOW', () => {
  const width = measureTextWidthPx('уважает границы кадра', {
    fontFamily: 'DejaVu Sans',
    fontSizePx: 72,
    fontWeight: 700,
  });
  assert.ok(width >= 1018, `фактическая ширина строки не должна занижаться (получено ${width})`);
  assert.ok(width > TEXT_ZONE_SPECS.hook.width);
  assert.equal(
    width,
    measureTextWidthPx('уважает границы кадра', { fontFamily: 'DejaVu Sans', fontSizePx: 72, fontWeight: 700 }),
    'расчёт детерминирован',
  );
  const regular = measureTextWidthPx('уважает границы кадра', {
    fontFamily: 'DejaVu Sans',
    fontSizePx: 72,
    fontWeight: 500,
  });
  assert.ok(regular > 0 && regular < width, 'regular-начертание уже bold');
  const overflow = layoutText({
    text: 'Даже короткий ролик уважает границы кадра',
    role: 'hook',
    fontFamily: 'DejaVu Sans',
  });
  assert.equal(overflow.fits, false);
  assert.equal(overflow.overflow, true);
  assert.ok(overflow.lines.length > TEXT_ZONE_SPECS.hook.maxLines, 'строки не обрезаются молча');
});

test('design-code: маппинг legacy category/style в 4 типа (Q-S35-1=B)', () => {
  assert.equal(compositionTypeForLegacy('quote', 'quote_card'), 'quote_card');
  assert.equal(compositionTypeForLegacy('quote', 'quote_micro'), 'quote_card');
  assert.equal(compositionTypeForLegacy('quote_micro', undefined), 'quote_card');
  assert.equal(compositionTypeForLegacy('meme', 'meme_caption'), 'meme_caption');
  assert.equal(compositionTypeForLegacy('author_face', 'author_intro_memes'), 'author_intro_memes');
  assert.equal(compositionTypeForLegacy('photo_slideshow', undefined), 'photo_slideshow');
  for (const legacy of ['listicle', 'listicle_3', 'myth_fact', 'before_after', 'news', 'tutorial']) {
    assert.equal(compositionTypeForLegacy(legacy, legacy), null, `legacy ${legacy} архивируется`);
  }
});
