import test from 'node:test';
import assert from 'node:assert/strict';
import {
  COMPOSITION_TYPES,
  DESIGN_CODE_V2_VERSION,
  DESIGN_CODE_V3_VERSION,
  RENDERER_BUNDLE_VERSION,
  findUnsupportedGlyphs,
  getTextZoneSpec,
  listHangingIndentPx,
} from '@reels/contracts';
import { REMOTION_COMPOSITION_IDS } from '../../src/composition-id';
import { buildCompositionProps } from '../../src/props';
import { BASE_REFERENCE_MEDIA, REFERENCE_VARIANTS, buildReferenceCases } from '../support/reference-fixtures';
import { buildReferenceFramesManifest, type ReferenceFrameText } from '../support/reference-manifest';

const cases = buildReferenceCases();

function propsFor(index: number) {
  const referenceCase = cases[index]!;
  return buildCompositionProps(referenceCase.manifest, referenceCase.media);
}

test('эталонные кадры: все 4 типа, 5 вариантов + author-intro + 3 v2 quote_card + 12 v3 (F-18), 36 PNG', () => {
  assert.equal(cases.length, 36);
  assert.equal(new Set(cases.map((item) => item.id)).size, cases.length);
  for (const type of COMPOSITION_TYPES) {
    const variants = cases.filter((item) => item.compositionType === type).map((item) => item.variant);
    assert.deepEqual(
      variants,
      type === 'author_intro_memes'
        ? [...REFERENCE_VARIANTS, 'alt-style', 'author-intro', 'v3-max', 'v3-zones', 'v3-author-intro']
        : type === 'quote_card'
          ? [...REFERENCE_VARIANTS, 'alt-style', 'v2-max', 'v2-list', 'v2-b-zones', 'v3-max', 'v3-zones', 'v3-list', 'v3-b-zones', 'v3-max']
          : [...REFERENCE_VARIANTS, 'alt-style', 'v3-max', 'v3-zones'],
      `варианты ${type}`,
    );
  }
  for (const item of cases) {
    assert.match(
      item.fileName,
      /^[a-z_]+-(short|max|long-word|zones|alt-style|author-intro|v2-max|v2-list|v2-b-zones|v3-max|v3-zones|v3-list|v3-b-zones|v3-author-intro)\.png$/,
    );
    assert.match(
      item.id,
      /^[a-z_]+-(short|max|long-word|zones|alt-style|author-intro|v2-max|v2-list|v2-b-zones|v3-max|v3-zones|v3-list|v3-b-zones|v3-author-intro)$/,
    );
  }
});

test('эталонные кадры: props валидны, target-кадр внутри сцены после fade-in текста', () => {
  for (const [index, item] of cases.entries()) {
    const props = propsFor(index);
    assert.equal(props.composition_type, item.compositionType);
    assert.equal(props.composition_id, item.compositionType);
    assert.equal(props.width, 1080);
    assert.equal(props.height, 1920);
    assert.equal(props.fps, 30);
    const target = props.scenes[item.targetSceneOrdinal - 1];
    assert.ok(target, `${item.id}: целевая сцена`);
    assert.ok(
      item.frame >= target.start_frame && item.frame < target.start_frame + target.duration_frames,
      `${item.id}: frame ${item.frame} вне сцены`,
    );
    // Текст появляется за 8 кадров; эталонный кадр должен быть уже после появления.
    assert.ok(item.frame - target.start_frame >= 8, `${item.id}: кадр до окончания fade-in текста`);
    const singleTextTarget = ['v2-max', 'v2-list', 'v3-max', 'v3-list'].includes(item.variant);
    const minTexts = singleTextTarget ? 1 : 2;
    assert.ok(target.texts.length >= minTexts, `${item.id}: в целевой сцене должны быть текст-слоты`);

    for (const text of target.texts) {
      assert.match(text.content, /[А-Яа-яЁё]/, `${item.id}: кириллица в тексте`);
      assert.deepEqual(findUnsupportedGlyphs(text.content), [], `${item.id}: неподдерживаемые глифы`);
      const zone = getTextZoneSpec(text.role, props.design_code_version, item.compositionType);
      assert.ok(zone, `${item.id}: зона роли ${text.role}`);
      assert.ok(text.lines.length <= zone!.maxLines);
    }
  }
});

test('эталонные кадры: short/max/long-word/zones/alt-style и авторский кадр различают сценарии', () => {
  for (const item of cases) {
    const props = propsFor(cases.indexOf(item));
    const target = props.scenes[item.targetSceneOrdinal - 1]!;
    const roles = target.texts.map((text) => text.role);
    if (item.variant === 'short') {
      assert.equal(roles.length, 3, `${item.id}: short = hook + центральная зона + CTA`);
    }
    if (item.variant === 'max') {
      assert.equal(roles.length, 4, `${item.id}: max = все физические зоны`);
      // Максимальный текст должен занимать предельное число строк роли.
      for (const text of target.texts) {
        const zone = getTextZoneSpec(text.role, props.design_code_version, item.compositionType)!;
        assert.equal(
          text.lines.length,
          zone.maxLines,
          `${item.id}: ${text.role} должен заполнить maxLines`,
        );
      }
    }
    if (item.variant === 'long-word') {
      assert.equal(roles.length, 4);
      assert.ok(
        target.texts.some((text) => /высококвалифицированный|конкурентоспособно|электроэнергетика/.test(text.content)),
        `${item.id}: длинное слово`,
      );
    }
    if (item.variant === 'zones') {
      assert.equal(roles.length, 4);
      const central = roles.includes('quote') ? 'quote' : 'main';
      const lower = roles.includes('source') ? 'source' : 'caption';
      assert.ok(roles.includes('hook'));
      assert.ok(roles.includes(central));
      assert.ok(roles.includes(lower));
      assert.ok(roles.includes('cta'));
    }
    if (item.variant === 'alt-style') {
      assert.equal(roles.length, 4);
      assert.deepEqual(item.manifest.fonts, ['DejaVu Sans', 'Liberation Sans']);
      assert.deepEqual(item.manifest.color_palette, ['#0b132b', '#ffffff', '#ff5a5f']);
      for (const text of target.texts) {
        assert.equal(text.font_family, 'Liberation Sans', `${item.id}: альтернативный шрифт`);
      }
    }
    if (item.variant === 'author-intro') {
      assert.equal(item.compositionType, 'author_intro_memes');
      assert.deepEqual(roles.sort(), ['cta', 'hook']);
      assert.equal(target.media[0]?.kind, 'author_video');
      assert.ok(!roles.includes('main') && !roles.includes('quote'));
    }
    if (item.variant === 'v2-max' || item.variant === 'v2-list' || item.variant === 'v2-b-zones') {
      assert.equal(item.compositionType, 'quote_card');
      assert.equal(item.manifest.design_code_version, DESIGN_CODE_V2_VERSION);
      assert.equal(props.design_code_version, DESIGN_CODE_V2_VERSION);
    }
    if (item.variant === 'v2-max') {
      const quote = target.texts.find((text) => text.role === 'quote');
      assert.ok(quote, `${item.id}: quote-роль`);
      assert.ok(quote!.lines.length >= 5 && quote!.lines.length <= 6, `${item.id}: quote 5–6 строк`);
      assert.ok(quote!.font_size_px >= 48 && quote!.font_size_px <= 88);
    }
    if (item.variant === 'v2-list') {
      const list = target.texts.find((text) => text.role === 'list');
      assert.ok(list, `${item.id}: list-роль`);
      assert.equal(list!.list?.length, 5, `${item.id}: максимум 5 пунктов`);
      assert.deepEqual(list!.list!.map((item) => item.marker), ['1.', '2.', '3.', '4.', '5.']);
      assert.equal(
        list!.hanging_indent_px,
        listHangingIndentPx({
          fontFamily: list!.font_family,
          fontWeight: list!.font_weight,
          fontSizePx: list!.font_size_px,
        }),
        `${item.id}: висячий отступ = ширина маркера`,
      );
      assert.ok(list!.hanging_indent_px >= 48);
      assert.ok(list!.font_size_px >= 48 && list!.font_size_px <= 64);
      // Манифест/рендерер: строки первого пункта и продолжений совпадают с lines.
      const manifestLines = list!.list!.flatMap((entry) =>
        entry.lines.map((line, lineIndex) => (lineIndex === 0 ? `${entry.marker} ${line}` : line)),
      );
      assert.deepEqual(manifestLines, list!.lines);
    }
    if (item.variant === 'v2-b-zones') {
      const source = target.texts.find((text) => text.role === 'source');
      const caption = target.texts.find((text) => text.role === 'caption');
      assert.ok(source && caption, `${item.id}: source и caption в одной сцене B`);
      assert.deepEqual(source!.zone, { x: 60, y: 250, width: 960, height: 580 });
      assert.deepEqual(caption!.zone, { x: 60, y: 870, width: 960, height: 580 });
      assert.ok(source!.font_size_px >= 42 && source!.font_size_px <= 52);
      assert.ok(caption!.font_size_px >= 42 && caption!.font_size_px <= 52);
    }
  }
});

test('F-18 v3 эталоны: 12 обязательных кадров, hook 60/3 и main/quote 120/6, профили зон v3', () => {
  const v3Cases = cases.filter((item) => item.variant.startsWith('v3-'));
  assert.equal(v3Cases.length, 12);
  const ids = v3Cases.map((item) => item.id).sort();
  assert.deepEqual(ids, [
    'author_intro_memes-v3-author-intro',
    'author_intro_memes-v3-max',
    'author_intro_memes-v3-zones',
    'meme_caption-v3-max',
    'meme_caption-v3-zones',
    'photo_slideshow-v3-max',
    'photo_slideshow-v3-zones',
    'quote_card-v3-b-zones',
    'quote_card-v3-list',
    'quote_card-v3-max',
    'quote_card-v3-zones',
    'quote_micro-v3-max',
  ]);
  for (const item of v3Cases) {
    const props = propsFor(cases.indexOf(item));
    assert.equal(props.design_code_version, DESIGN_CODE_V3_VERSION, `${item.id}: v3 props`);
    assert.equal(item.manifest.design_code_version, DESIGN_CODE_V3_VERSION, `${item.id}: v3 manifest`);
  }
  const hookText = 'Как начать разговор\nПросить о помощи, и\nи не бойся сказать о';
  const mainText =
    'Просить о поддержке — не слабость: назови чувство словами, выбери человека, которому доверяешь, и попроси помощи сейчас.';
  assert.equal(hookText.length, 60);
  assert.equal(mainText.length, 120);
  const photoMax = cases.find((item) => item.id === 'photo_slideshow-v3-max')!;
  const photoProps = propsFor(cases.indexOf(photoMax));
  const photoTexts = photoProps.scenes[0]!.texts;
  const hook = photoTexts.find((text) => text.role === 'hook')!;
  const main = photoTexts.find((text) => text.role === 'main')!;
  assert.equal(hook.content.length, 60);
  assert.equal(hook.zone.height, 310);
  assert.ok(hook.lines.length <= 3 && hook.lines.length >= 1);
  assert.equal(main.content.length, 120);
  assert.equal(main.zone.height, 560);
  assert.ok(main.lines.length <= 6 && main.lines.length >= 1);
  // quote_card v3-max: quote 120/6 строк; quote_micro-v3-max — 3 сцены и тот же quote.
  const quoteMax = cases.find((item) => item.id === 'quote_card-v3-max')!;
  const quoteTexts = propsFor(cases.indexOf(quoteMax)).scenes[1]!.texts;
  const quote = quoteTexts.find((text) => text.role === 'quote')!;
  assert.equal(quote.content.length, 120);
  assert.ok(quote.lines.length <= 6 && quote.lines.length >= 1);
  const micro = cases.find((item) => item.id === 'quote_micro-v3-max')!;
  assert.equal(micro.compositionType, 'quote_card');
  assert.equal(propsFor(cases.indexOf(micro)).scenes.length, 3);
  // list только quote_card; v3 list — 5 пунктов.
  const listCase = cases.find((item) => item.id === 'quote_card-v3-list')!;
  const listText = propsFor(cases.indexOf(listCase)).scenes[1]!.texts.find((text) => text.role === 'list')!;
  assert.equal(listText.list?.length, 5);
  // v2-кадры не переписаны и остаются в наборе.
  assert.equal(cases.filter((item) => item.variant.startsWith('v2-')).length, 3);
});

test('эталонные кадры: quote_card покрывает цветной фон и фото-фон с подложкой', () => {
  const color = cases.filter(
    (item) =>
      item.compositionType === 'quote_card' &&
      (item.variant === 'short' || item.variant === 'max' || item.variant === 'long-word'),
  );
  const photo = cases.find((item) => item.compositionType === 'quote_card' && item.variant === 'zones');
  assert.equal(color.length, 3);
  // alt-style проверяется отдельным тестом (другой шрифт/палитра), он тоже цветной фон.
  assert.ok(photo);
  for (const item of color) {
    const props = propsFor(cases.indexOf(item));
    assert.equal(props.scenes[item.targetSceneOrdinal - 1]!.background.type, 'color');
    assert.equal(props.scenes[item.targetSceneOrdinal - 1]!.texts[0]!.plate, null);
  }
  const photoProps = propsFor(cases.indexOf(photo!));
  assert.equal(photoProps.scenes[photo!.targetSceneOrdinal - 1]!.background.type, 'media');
  assert.ok(photoProps.scenes[photo!.targetSceneOrdinal - 1]!.texts[0]!.plate);
});

test('манифест эталонных кадров: версии, safe zones, фильтры и owner_confirmation=pending', () => {
  const records = cases.map((item, index) => {
    const props = propsFor(index);
    const target = props.scenes[item.targetSceneOrdinal - 1]!;
    const texts: ReferenceFrameText[] = target.texts.map((text) => ({
      slot_id: text.slot_id,
      role: text.role,
      content: text.content,
      lines: text.lines,
      font_size_px: text.font_size_px,
      line_height: text.line_height,
      font_family: text.font_family,
      plate: text.plate,
      list: text.list ? text.list.map((item) => ({ marker: item.marker, lines: [...item.lines] })) : null,
      hanging_indent_px: text.hanging_indent_px,
    }));
    return {
      case: item,
      checksum_sha256: 'a'.repeat(64),
      width: 1080 as const,
      height: 1920 as const,
      texts,
    };
  });
  const meta = {
    designCodeVersion: DESIGN_CODE_V3_VERSION,
    bundleVersion: RENDERER_BUNDLE_VERSION,
    remotionVersion: '4.0.550',
    fonts: ['DejaVu Sans'],
  };
  const manifest = buildReferenceFramesManifest({ frames: records, meta });
  assert.equal(manifest.schema_version, 'reference-frames.v1');
  assert.equal(manifest.sprint, '3.5');
  assert.equal(manifest.design_code_version, DESIGN_CODE_V3_VERSION);
  assert.equal(manifest.bundle_version, RENDERER_BUNDLE_VERSION);
  assert.equal(manifest.remotion_version, '4.0.550');
  assert.deepEqual(manifest.safe_zones, { top_px: 250, bottom_px: 350, side_px: 60 });
  assert.deepEqual(manifest.content_area, { x: 60, y: 250, width: 960, height: 1320 });
  // 4 типа × (short/max/long-word/zones) + alt-style каждого типа (4) + author-intro (1)
  // + 3 эталона design-code.v2 (F-09/F-12) + 12 эталонов design-code.v3 (F-18) = 36.
  assert.equal(manifest.frame_count, 36);
  assert.equal(manifest.frames.length, 36);
  assert.equal(manifest.frames.find((frame) => frame.variant === 'v3-max')?.design_code_version, DESIGN_CODE_V3_VERSION);
  assert.equal(manifest.owner_confirmation, 'pending');
  assert.equal(manifest.frames[0]!.file, 'photo_slideshow-short.png');
  assert.equal(manifest.frames[0]!.remotion_id, REMOTION_COMPOSITION_IDS.photo_slideshow);
  const zonesQuote = manifest.frames.find(
    (frame) => frame.composition_type === 'quote_card' && frame.variant === 'zones',
  );
  assert.ok(zonesQuote);
  assert.deepEqual(zonesQuote.media_kinds, ['photo']);
  assert.ok(zonesQuote.text_slots.some((text) => text.role === 'quote'));
  const v2List = manifest.frames.find((frame) => frame.variant === 'v2-list');
  assert.ok(v2List);
  assert.ok(v2List!.text_slots.some((text) => text.role === 'list'));
  // Повторная сборка из тех же данных не зависит от времени/случайности.
  assert.deepEqual(buildReferenceFramesManifest({ frames: records, meta }), manifest);
  // Медиа-ссылки в фикстурах используют только тестовые (синтетические) ассеты.
  assert.equal(BASE_REFERENCE_MEDIA.photos.length, 3);
});
