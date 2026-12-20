import test from 'node:test';
import assert from 'node:assert/strict';
import {
  ALLOWED_FONT_FAMILIES,
  CANVAS,
  COMPOSITION_TYPES,
  CONTENT_AREA,
  DESIGN_CODE_V1,
  DESIGN_CODE_V2,
  DESIGN_CODE_V2_VERSION,
  DESIGN_CODE_V3,
  DESIGN_CODE_V3_VERSION,
  DESIGN_CODE_V4,
  DESIGN_CODE_V4_VERSION,
  DESIGN_CODE_VERSION,
  LIST_SPEC,
  SAFE_ZONES,
  TEXT_ZONE_SPECS,
  TEXT_ZONE_SPECS_V2,
  TEXT_ZONE_SPECS_V3,
  TEXT_ZONE_SPECS_V4,
  TRANSITION_DURATION_RANGES,
  compositionRoleAllowlistFor,
  compositionTypeForLegacy,
  compositionZoneProfileV3,
  contrastRatio,
  getTextZoneSpec,
  isAllowedFont,
  isDesignCodeVersion,
  isPlateContrastSufficient,
  isTransitionDurationValid,
  layoutText,
  listHangingIndentPx,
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

test('F-09/F-12 design-code.v2: safe zones 250/350/60, quote/cta/list/source/caption по TZ §2.1.1', () => {
  assert.equal(DESIGN_CODE_VERSION, 'design-code.v1');
  assert.equal(DESIGN_CODE_V2_VERSION, 'design-code.v2');
  assert.equal(DESIGN_CODE_V2.version, 'design-code.v2');
  assert.equal(isDesignCodeVersion('design-code.v1'), true);
  assert.equal(isDesignCodeVersion('design-code.v2'), true);
  assert.equal(isDesignCodeVersion('design-code.v3'), true);
  assert.deepEqual(DESIGN_CODE_V2.safeZones, { top: 250, bottom: 350, side: 60 });
  assert.deepEqual(DESIGN_CODE_V2.contentArea, { x: 60, y: 250, width: 960, height: 1320 });
  // v1 не переписан.
  assert.deepEqual(SAFE_ZONES, { top: 250, bottom: 350, side: 60 });
  assert.equal(TEXT_ZONE_SPECS.quote.maxLines, 4);
  assert.equal(TEXT_ZONE_SPECS.quote.fontSizeLowerBoundPx, 56);
  assert.equal(TEXT_ZONE_SPECS.source.zone, 'caption');
  // v2: quote 48–88/5–6; list 48–64/6/1.25; source+caption B; cta 42–72/3.
  const quote = TEXT_ZONE_SPECS_V2.quote;
  assert.equal(quote.y, 600);
  assert.equal(quote.height, 560);
  assert.equal(quote.fontSizeMaxPx, 88);
  assert.equal(quote.fontSizeLowerBoundPx, 48);
  assert.equal(quote.maxLines, 6);
  assert.equal(quote.lineHeight, 1.2);
  const list = TEXT_ZONE_SPECS_V2.list;
  assert.deepEqual(list, {
    zone: 'list',
    x: 60,
    y: 600,
    width: 960,
    height: 560,
    fontSizeMaxPx: 64,
    fontSizeMinPx: 48,
    fontSizeLowerBoundPx: 48,
    lineHeight: 1.25,
    maxLines: 6,
    fontWeight: list.fontWeight,
  });
  assert.equal(LIST_SPEC.maxItems, 5);
  assert.equal(LIST_SPEC.hangingIndentPx, 48);
  const source = TEXT_ZONE_SPECS_V2.source;
  const caption = TEXT_ZONE_SPECS_V2.caption;
  assert.equal(source.zone, 'source');
  assert.equal(source.y, 250);
  assert.equal(source.height, 580);
  assert.equal(source.fontSizeMaxPx, 52);
  assert.equal(source.fontSizeLowerBoundPx, 42);
  assert.equal(source.maxLines, 6);
  assert.equal(source.fontWeight, 500);
  assert.equal(caption.zone, 'caption');
  assert.equal(caption.y, 870);
  assert.equal(caption.height, 580);
  assert.equal(caption.fontSizeLowerBoundPx, 42);
  assert.equal(caption.maxLines, 6);
  assert.equal(caption.fontWeight, 500);
  assert.equal(source.y + source.height + 40, caption.y);
  const cta = TEXT_ZONE_SPECS_V2.cta;
  assert.equal(cta.y, 1310);
  assert.equal(cta.height, 260);
  assert.equal(cta.fontSizeMaxPx, 72);
  assert.equal(cta.fontSizeLowerBoundPx, 42);
  assert.equal(cta.maxLines, 3);
  assert.equal(cta.y + cta.height, 1570);
  // hook не изменился.
  assert.deepEqual(TEXT_ZONE_SPECS_V2.hook, TEXT_ZONE_SPECS.hook);
  for (const zone of Object.values(TEXT_ZONE_SPECS_V2)) {
    assert.equal(zone.x, 60);
    assert.equal(zone.width, 960);
    assert.ok(zone.fontSizeLowerBoundPx >= DESIGN_CODE_V1.minFontPx);
    assert.ok(zone.y >= 250 && zone.y + zone.height <= 1570);
  }
  // list доступен только в v2 и только для quote_card.
  assert.equal(getTextZoneSpec('list', 'design-code.v1'), undefined);
  assert.ok(getTextZoneSpec('list', 'design-code.v2'));
  assert.ok(compositionRoleAllowlistFor('quote_card', 'design-code.v2').includes('list'));
  assert.ok(!compositionRoleAllowlistFor('quote_card', 'design-code.v1').includes('list'));
  assert.ok(!compositionRoleAllowlistFor('photo_slideshow', 'design-code.v2').includes('list'));
});

test('F-09/F-12: v2 quote/cta вмещают длинные строки; v1-поведение сохраняется; TEXT_OVERFLOW без обрезки', () => {
  // 81-символьный эталон F-12/seed v5 проходит layoutText v2 (quote 5–6 строк).
  const quote81 = 'Цитата: перенос по пиксельной ширине, кириллица, длинные слова и безопасные зоны.';
  assert.equal(quote81.length, 81);
  const quoteV2 = layoutText({ text: quote81, role: 'quote', fontFamily: 'DejaVu Sans', designCodeVersion: 'design-code.v2' });
  assert.equal(quoteV2.fits, true);
  assert.equal(quoteV2.designCodeVersion, 'design-code.v2');
  assert.ok(quoteV2.fontSizePx >= 48 && quoteV2.fontSizePx <= 88);
  assert.ok(quoteV2.lines.length >= 5 && quoteV2.lines.length <= 6, `quote строк: ${quoteV2.lines.length}`);
  // v1 quote имеет 4 строки и на этом тексте уменьшается до 64/56 — сравним, что версии различаются.
  const quoteV1 = layoutText({ text: quote81, role: 'quote', fontFamily: 'DejaVu Sans' });
  assert.equal(quoteV1.designCodeVersion, 'design-code.v1');
  assert.ok(quoteV1.lines.length <= 4);
  // CTA 42 символа проходит v2 (до 3 строк, 42–72), как и v1.
  const cta42 = 'Напиши мне и расскажи свою историю сегодня';
  const ctaV2 = layoutText({ text: cta42, role: 'cta', fontFamily: 'DejaVu Sans', designCodeVersion: 'design-code.v2' });
  assert.equal(ctaV2.fits, true);
  assert.ok(ctaV2.fontSizePx >= 42 && ctaV2.fontSizePx <= 72);
  // v2 source/caption — отдельные зоны (две строки совместимы в одной сцене).
  const source = layoutText({ text: 'Источник: кириллица, длинные слова', role: 'source', fontFamily: 'DejaVu Sans', designCodeVersion: 'design-code.v2' });
  const caption = layoutText({ text: 'Подпись: кириллица, длинные слова', role: 'caption', fontFamily: 'DejaVu Sans', designCodeVersion: 'design-code.v2' });
  assert.equal(source.fits, true);
  assert.equal(caption.fits, true);
  assert.ok(source.blockHeightPx + 40 + caption.blockHeightPx <= 1570 - 250);
  // Невместимый текст даёт overflow, строки не обрезаются молча.
  const tooLong = 'Очень длинный текст цитаты '.repeat(30);
  const overflow = layoutText({ text: tooLong, role: 'quote', fontFamily: 'DejaVu Sans', designCodeVersion: 'design-code.v2' });
  assert.equal(overflow.fits, false);
  assert.equal(overflow.overflow, true);
  assert.equal(overflow.fontSizePx, 48);
  assert.equal(overflow.lines.join(' ').replace(/\s+/g, ' ').trim(), tooLong.trim());
});

test('F-18/B2+H2 design-code.v3: hook 3 строки/60, main 6 строк/120, профили зон по composition_type; v1/v2 не изменены', () => {
  assert.equal(DESIGN_CODE_V3_VERSION, 'design-code.v3');
  assert.equal(DESIGN_CODE_V3.version, 'design-code.v3');
  assert.deepEqual(DESIGN_CODE_V3.safeZones, { top: 250, bottom: 350, side: 60 });
  assert.deepEqual(DESIGN_CODE_V3.contentArea, { x: 60, y: 250, width: 960, height: 1320 });
  const hook = TEXT_ZONE_SPECS_V3.quote_card.hook!;
  assert.equal(hook.maxLines, 3);
  assert.equal(hook.fontSizeMaxPx, 112);
  assert.equal(hook.fontSizeMinPx, 88);
  assert.equal(hook.fontSizeLowerBoundPx, 72);
  assert.equal(hook.height, 310);
  assert.deepEqual(TEXT_ZONE_SPECS_V3.main.hook, hook);
  const main = TEXT_ZONE_SPECS_V3.quote_card.main!;
  assert.equal(main.maxLines, 6);
  assert.equal(main.fontSizeMaxPx, 80);
  assert.equal(main.fontSizeMinPx, 56);
  assert.equal(main.fontSizeLowerBoundPx, 48);
  assert.equal(main.height, 560);
  // quote/list и profile quote_card — как v2.
  assert.deepEqual(TEXT_ZONE_SPECS_V3.quote_card.quote, TEXT_ZONE_SPECS_V2.quote);
  assert.deepEqual(TEXT_ZONE_SPECS_V3.quote_card.list, TEXT_ZONE_SPECS_V2.list);
  assert.deepEqual(TEXT_ZONE_SPECS_V3.quote_card.source, TEXT_ZONE_SPECS_V2.source);
  assert.deepEqual(TEXT_ZONE_SPECS_V3.quote_card.caption, TEXT_ZONE_SPECS_V2.caption);
  assert.deepEqual(TEXT_ZONE_SPECS_V3.quote_card.cta, TEXT_ZONE_SPECS_V2.cta);
  // main-группа: caption/source/cta — v1-зоны.
  assert.deepEqual(TEXT_ZONE_SPECS_V3.main.caption, TEXT_ZONE_SPECS.caption);
  assert.deepEqual(TEXT_ZONE_SPECS_V3.main.source, TEXT_ZONE_SPECS.source);
  assert.deepEqual(TEXT_ZONE_SPECS_V3.main.cta, TEXT_ZONE_SPECS.cta);
  assert.equal(compositionZoneProfileV3('quote_card'), 'quote_card');
  for (const type of ['photo_slideshow', 'meme_caption', 'author_intro_memes'] as const) {
    assert.equal(compositionZoneProfileV3(type), 'main');
  }
  // list только quote_card; quote недоступен main-профилю; role без зоны — undefined, не fallback.
  assert.ok(getTextZoneSpec('list', 'design-code.v3', 'quote_card'));
  assert.equal(getTextZoneSpec('list', 'design-code.v3', 'photo_slideshow'), undefined);
  assert.ok(getTextZoneSpec('quote', 'design-code.v3', 'quote_card'));
  assert.equal(getTextZoneSpec('quote', 'design-code.v3', 'meme_caption'), undefined);
  assert.equal(getTextZoneSpec('main', 'design-code.v3', 'quote_card')?.maxLines, 6);
  assert.equal(getTextZoneSpec('main', 'design-code.v3'), undefined, 'v3 требует composition_type');
  // v3 разрешён всем 4 типам; v2 — только quote_card.
  for (const type of ['photo_slideshow', 'meme_caption', 'author_intro_memes', 'quote_card'] as const) {
    assert.ok(compositionRoleAllowlistFor(type, 'design-code.v3').includes('hook'));
    assert.ok(compositionRoleAllowlistFor(type, 'design-code.v3').includes('cta'));
  }
  // Максимальные тексты v3 (60/120/120) проходят фактическую раскладку 3/6/6 строк.
  const hook60 = 'Как начать разговор\nПросить о помощи, и\nи не бойся сказать о';
  const main120 =
    'Просить о поддержке — не слабость: назови чувство словами, выбери человека, которому доверяешь, и попроси помощи сейчас.';
  assert.equal(hook60.length, 60);
  assert.equal(main120.length, 120);
  const hookLayout = layoutText({
    text: hook60,
    role: 'hook',
    fontFamily: 'DejaVu Sans',
    designCodeVersion: 'design-code.v3',
    compositionType: 'photo_slideshow',
  });
  assert.equal(hookLayout.fits, true);
  assert.ok(hookLayout.lines.length <= 3);
  const mainLayout = layoutText({
    text: main120,
    role: 'main',
    fontFamily: 'DejaVu Sans',
    designCodeVersion: 'design-code.v3',
    compositionType: 'photo_slideshow',
  });
  assert.equal(mainLayout.fits, true);
  assert.ok(mainLayout.lines.length <= 6);
  const quoteLayout = layoutText({
    text: main120,
    role: 'quote',
    fontFamily: 'DejaVu Sans',
    designCodeVersion: 'design-code.v3',
    compositionType: 'quote_card',
  });
  assert.equal(quoteLayout.fits, true);
  assert.ok(quoteLayout.lines.length <= 6);
  // v3 не меняет v1/v2-константы и safe zones.
  assert.equal(TEXT_ZONE_SPECS.hook.maxLines, 2);
  assert.equal(TEXT_ZONE_SPECS_V2.hook.maxLines, 2);
  assert.equal(DESIGN_CODE_V2.version, 'design-code.v2');
});

test('F-18 residual design-code.v4: hook 60/72, caption 80/42, CTA 60/48 и max-тексты помещаются; v1/v2/v3 не переписаны', () => {
  assert.equal(DESIGN_CODE_V4_VERSION, 'design-code.v4');
  assert.equal(DESIGN_CODE_V4.version, 'design-code.v4');
  assert.equal(isDesignCodeVersion('design-code.v4'), true);
  assert.deepEqual(DESIGN_CODE_V4.safeZones, { top: 250, bottom: 350, side: 60 });
  assert.deepEqual(DESIGN_CODE_V4.contentArea, { x: 60, y: 250, width: 960, height: 1320 });
  // v4: hook 4 строки/340, caption|source 4 строки/210, CTA 3 строки/200, main/quote/list y 630.
  for (const profile of [TEXT_ZONE_SPECS_V4.quote_card, TEXT_ZONE_SPECS_V4.main]) {
    const hook = profile.hook!;
    assert.equal(hook.y, 250);
    assert.equal(hook.height, 340);
    assert.equal(hook.maxLines, 4);
    assert.equal(hook.fontSizeLowerBoundPx, 72);
    const main = profile.main!;
    assert.equal(main.y, 630);
    assert.equal(main.height, 450);
    assert.equal(main.maxLines, 6);
    assert.equal(main.fontSizeLowerBoundPx, 48);
    assert.equal(profile.cta!.maxLines, 3);
  }
  assert.deepEqual(TEXT_ZONE_SPECS_V4.main.caption, {
    ...TEXT_ZONE_SPECS.caption,
    y: 1120,
    height: 210,
    maxLines: 4,
  });
  assert.deepEqual(TEXT_ZONE_SPECS_V4.main.source, {
    ...TEXT_ZONE_SPECS.source,
    y: 1120,
    height: 210,
    maxLines: 4,
  });
  assert.equal(TEXT_ZONE_SPECS_V4.main.cta!.maxLines, 3);
  assert.equal(TEXT_ZONE_SPECS_V4.main.cta!.height, 200);
  // quote_card сохраняет B-зоны source/caption и сдвигает quote/list под hook.
  assert.deepEqual(TEXT_ZONE_SPECS_V4.quote_card.source, TEXT_ZONE_SPECS_V2.source);
  assert.deepEqual(TEXT_ZONE_SPECS_V4.quote_card.caption, TEXT_ZONE_SPECS_V2.caption);
  assert.equal(TEXT_ZONE_SPECS_V4.quote_card.quote!.y, 630);
  assert.equal(TEXT_ZONE_SPECS_V4.quote_card.list!.y, 630);
  // Зоны внутри контентной области и не пересекаются в main-профиле и его сценах.
  const mainCaption = TEXT_ZONE_SPECS_V4.main.caption!;
  assert.equal(TEXT_ZONE_SPECS_V4.main.main!.y + TEXT_ZONE_SPECS_V4.main.main!.height + 40, mainCaption.y);
  assert.equal(mainCaption.y + mainCaption.height + 40, TEXT_ZONE_SPECS_V4.main.cta!.y);
  assert.equal(TEXT_ZONE_SPECS_V4.main.cta!.y + TEXT_ZONE_SPECS_V4.main.cta!.height, 1570);
  // v1/v2/v3-константы не переписаны.
  assert.equal(TEXT_ZONE_SPECS.hook.maxLines, 2);
  assert.equal(TEXT_ZONE_SPECS.caption.maxLines, 2);
  assert.equal(TEXT_ZONE_SPECS_V2.hook.maxLines, 2);
  assert.equal(TEXT_ZONE_SPECS_V3.main.hook!.maxLines, 3);
  assert.equal(TEXT_ZONE_SPECS_V3.main.caption!.maxLines, 2);
  assert.equal(TEXT_ZONE_SPECS_V3.main.caption!.height, 130);

  const hook60 = 'Как реагировать на буллинг в школе и поддержать ребёнка дома';
  const caption80 = 'Как реагировать на буллинг: спокойно поговорите с ребёнком и защитите его прямо!';
  const cta60 = 'Напишите мне, если хотите обсудить и помочь ребёнку в школе!';
  const main120 =
    'Просить о поддержке — не слабость: назови чувство словами, выбери человека, которому доверяешь, и попроси помощи сейчас.';
  assert.equal(hook60.length, 60);
  assert.equal(caption80.length, 80);
  assert.equal(cta60.length, 60);
  assert.equal(main120.length, 120);

  // Прод-симптом (job 802bd7d1): v3 с теми же бюджетами не вмещает 60/72 и 80/42.
  for (const text of [hook60]) {
    const v3 = layoutText({
      text,
      role: 'hook',
      fontFamily: 'DejaVu Sans',
      plate: true,
      designCodeVersion: 'design-code.v3',
      compositionType: 'photo_slideshow',
    });
    assert.equal(v3.fits, false, 'v3: hook 60 при 72px не помещается (история не переписана)');
    assert.ok(v3.lines.length > 3);
    assert.equal(v3.fontSizePx, 72);
  }
  {
    const v3 = layoutText({
      text: caption80,
      role: 'caption',
      fontFamily: 'DejaVu Sans',
      plate: true,
      designCodeVersion: 'design-code.v3',
      compositionType: 'photo_slideshow',
    });
    assert.equal(v3.fits, false, 'v3: caption 80 при 42px не помещается (история не переписана)');
    assert.ok(v3.lines.length > 2);
    assert.equal(v3.fontSizePx, 42);
  }

  // v4 для всех 4 типов (main-профиль) — max-тексты помещаются на нижних пределах.
  for (const type of ['photo_slideshow', 'meme_caption', 'author_intro_memes'] as const) {
    const hook = layoutText({
      text: hook60,
      role: 'hook',
      fontFamily: 'DejaVu Sans',
      plate: true,
      designCodeVersion: 'design-code.v4',
      compositionType: type,
    });
    assert.equal(hook.fits, true, `${type}: hook 60/72 помещается`);
    assert.ok(hook.lines.length <= 4);
    assert.ok(hook.fontSizePx >= 72);
    for (const role of ['caption', 'source'] as const) {
      const lower = layoutText({
        text: caption80,
        role,
        fontFamily: 'DejaVu Sans',
        plate: true,
        designCodeVersion: 'design-code.v4',
        compositionType: type,
      });
      assert.equal(lower.fits, true, `${type}/${role}: 80/42 помещается`);
      assert.ok(lower.lines.length <= 4);
      assert.ok(lower.fontSizePx >= 42 && lower.fontSizePx <= 52);
    }
    const cta = layoutText({
      text: cta60,
      role: 'cta',
      fontFamily: 'DejaVu Sans',
      plate: true,
      designCodeVersion: 'design-code.v4',
      compositionType: type,
    });
    assert.equal(cta.fits, true, `${type}: CTA 60/48 помещается`);
    assert.ok(cta.lines.length <= 3);
    assert.ok(cta.fontSizePx >= 48 && cta.fontSizePx <= 72);
    const main = layoutText({
      text: main120,
      role: 'main',
      fontFamily: 'DejaVu Sans',
      plate: true,
      designCodeVersion: 'design-code.v4',
      compositionType: type,
    });
    assert.equal(main.fits, true, `${type}: main 120/48 помещается`);
    assert.ok(main.lines.length <= 6);
    assert.ok(main.fontSizePx >= 48 && main.fontSizePx <= 80);
  }
  // quote_card/quote_micro (профиль quote_card): hook 60/72, quote 120/48, source 80/42, CTA 60/42.
  for (const role of ['hook', 'quote', 'source', 'caption', 'cta'] as const) {
    const text = role === 'hook' ? hook60 : role === 'caption' || role === 'source' ? caption80 : role === 'cta' ? cta60 : main120;
    const layout = layoutText({
      text,
      role,
      fontFamily: 'DejaVu Sans',
      designCodeVersion: 'design-code.v4',
      compositionType: 'quote_card',
    });
    assert.equal(layout.fits, true, `quote_card/${role}: max-текст помещается`);
    assert.ok(layout.fontSizePx >= 42);
    assert.ok(layout.lines.length <= getTextZoneSpec(role, 'design-code.v4', 'quote_card')!.maxLines);
  }
  assert.ok(getTextZoneSpec('list', 'design-code.v4', 'quote_card'));
  assert.equal(getTextZoneSpec('list', 'design-code.v4', 'photo_slideshow'), undefined);
  assert.equal(getTextZoneSpec('quote', 'design-code.v4', 'photo_slideshow'), undefined);
  // v4 разрешён всем 4 типам; роли hook/cta доступны.
  for (const type of ['photo_slideshow', 'meme_caption', 'author_intro_memes', 'quote_card'] as const) {
    assert.ok(compositionRoleAllowlistFor(type, 'design-code.v4').includes('hook'));
    assert.ok(compositionRoleAllowlistFor(type, 'design-code.v4').includes('cta'));
  }
});

test('F-09: list-роль — нумерация 1.–5., до 6 строк, висячий отступ ≥48 по ширине маркера, без вложенных списков', () => {
  const listText = 'Внимание к себе\nГраницы\nПросьба о помощи';
  const layout = layoutText({
    text: listText,
    role: 'list',
    fontFamily: 'DejaVu Sans',
    designCodeVersion: 'design-code.v2',
  });
  assert.equal(layout.fits, true);
  assert.ok(layout.fontSizePx >= 48 && layout.fontSizePx <= 64);
  assert.ok(layout.lines.length <= 6);
  const expectedIndent = listHangingIndentPx({
    fontFamily: layout.fontFamily,
    fontWeight: layout.fontWeight,
    fontSizePx: layout.fontSizePx,
  });
  assert.equal(layout.list?.hangingIndentPx, expectedIndent);
  assert.ok(layout.list!.hangingIndentPx >= LIST_SPEC.hangingIndentPx);
  for (const item of layout.list!.items) {
    assert.ok(
      measureTextWidthPx(`${item.marker} `, {
        fontFamily: layout.fontFamily,
        fontWeight: layout.fontWeight,
        fontSizePx: layout.fontSizePx,
      }) <= layout.list!.hangingIndentPx + 0.001,
      `маркер ${item.marker} не шире висячего отступа`,
    );
  }
  assert.deepEqual(layout.list?.items.map((item) => item.marker), ['1.', '2.', '3.']);
  assert.equal(layout.lines[0]?.startsWith('1. '), true);
  assert.equal(layout.lines.join('\n').replace(/^\d+\. /gm, ''), listText);
  // Максимум 5 пунктов (S35-27): пять помещаются, шестой — overflow.
  const five = layoutText({
    text: 'Внимание к себе\nГраницы\nПросьба о помощи\nОпора на близких\nОтдых без чувства вины',
    role: 'list',
    fontFamily: 'DejaVu Sans',
    designCodeVersion: 'design-code.v2',
  });
  assert.equal(five.fits, true);
  assert.deepEqual(five.list?.items.map((item) => item.marker), ['1.', '2.', '3.', '4.', '5.']);
  assert.ok(five.lines.length <= 6);
  // max 5 пунктов: шестой — overflow, без обрезки списка молча.
  const six = layoutText({
    text: 'Один\nДва\nТри\nЧетыре\nПять\nШесть',
    role: 'list',
    fontFamily: 'DejaVu Sans',
    designCodeVersion: 'design-code.v2',
  });
  assert.equal(six.fits, false);
  assert.equal(six.overflow, true);
  // вложенный список (строка с отступом) — overflow.
  const nested = layoutText({
    text: 'Первый\n  вложенный',
    role: 'list',
    fontFamily: 'DejaVu Sans',
    designCodeVersion: 'design-code.v2',
  });
  assert.equal(nested.fits, false);
  // list недоступен в design-code.v1.
  assert.throws(
    () => layoutText({ text: listText, role: 'list', fontFamily: 'DejaVu Sans' }),
    /недоступна/,
  );
});
