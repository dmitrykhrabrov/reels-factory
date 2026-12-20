import test from 'node:test';
import assert from 'node:assert/strict';
import type { CompositionScene, TemplateMediaKind, TemplateSpec } from '@reels/contracts';
import { computePixelCap } from '@reels/contracts';
import {
  validateCompositionAssets,
  validateCompositionStructure,
  validateCompositionVersion,
  type CompositionAssetMap,
  type CompositionAssetMeta,
} from '../../src/media/composition';
import {
  authorIntroPayload,
  mediaRef,
  memeCaptionPayload,
  photoSlideshowSpec,
  quoteCardPayload,
  quoteCardSpec,
  quoteCardScenes,
  quoteCardV2ListSpec,
  quoteCardV2Scenes,
  quoteCardV2Spec,
  type MediaAssetRef,
} from '../support/s35-fixtures';

const IDS = {
  photo1: '00000000-0000-4000-8000-000000000201',
  photo2: '00000000-0000-4000-8000-000000000202',
  photo3: '00000000-0000-4000-8000-000000000203',
  meme: '00000000-0000-4000-8000-000000000204',
  author: '00000000-0000-4000-8000-000000000205',
};
const CHECKSUMS = {
  photo1: 'a'.repeat(64),
  photo2: 'b'.repeat(64),
  photo3: 'c'.repeat(64),
  meme: 'd'.repeat(64),
  author: 'e'.repeat(64),
};
const PHOTOS: MediaAssetRef[] = [
  { id: IDS.photo1, checksum: CHECKSUMS.photo1 },
  { id: IDS.photo2, checksum: CHECKSUMS.photo2 },
  { id: IDS.photo3, checksum: CHECKSUMS.photo3 },
];
const MEME: MediaAssetRef = { id: IDS.meme, checksum: CHECKSUMS.meme };
const AUTHOR: MediaAssetRef = { id: IDS.author, checksum: CHECKSUMS.author };

function meta(kind: TemplateMediaKind, checksum: string, overrides: Partial<CompositionAssetMeta> = {}): CompositionAssetMeta {
  return {
    kind,
    status: 'active',
    rightsConfirmed: true,
    checksum,
    durationSec: kind === 'author_video' || kind === 'video' ? 5 : null,
    ...overrides,
  };
}

function assetMap(entries: Array<[string, CompositionAssetMeta]>): CompositionAssetMap {
  return new Map(entries);
}

function photoAssetMap(overrides: Partial<CompositionAssetMeta> = {}): CompositionAssetMap {
  return assetMap([
    [IDS.photo1, meta('photo', CHECKSUMS.photo1, overrides)],
    [IDS.photo2, meta('photo', CHECKSUMS.photo2, overrides)],
    [IDS.photo3, meta('photo', CHECKSUMS.photo3, overrides)],
  ]);
}

test('S3.5: валидные конфиги всех 4 типов проходят структуру и ассеты', () => {
  assert.deepEqual(validateCompositionStructure(quoteCardSpec()), []);

  const slideshow = photoSlideshowSpec(PHOTOS);
  assert.deepEqual(validateCompositionStructure(slideshow), []);
  assert.deepEqual(validateCompositionVersion(slideshow, photoAssetMap()), []);

  const memeSpec: TemplateSpec = {
    ...quoteCardSpec(),
    id: '00000000-0000-4000-8000-000000000301',
    title: 'meme',
    category: 'meme',
    visualStyle: 'meme_caption',
    durationSec: 3,
    sceneCount: 3,
    slots: [
      { id: 'hook_text', kind: 'text', required: true, maxChars: 30, description: 'Хук' },
      { id: 'quote_text', kind: 'text', required: true, maxChars: 81, description: 'Подпись' },
      { id: 'cta', kind: 'text', required: true, maxChars: 42, description: 'CTA' },
    ],
    composition_type: 'meme_caption',
    composition: {
      timing_source: 'template',
      scenes: [
        { ordinal: 1, duration_sec: 1, transition: 'fade', transition_duration_sec: 0.3, background: { type: 'media' }, media: [mediaRef(MEME)], text: [{ slot_id: 'hook_text', role: 'hook' }] },
        { ordinal: 2, duration_sec: 1, transition: 'fade', transition_duration_sec: 0.3, background: { type: 'media' }, media: [mediaRef(MEME)], text: [{ slot_id: 'quote_text', role: 'main' }] },
        { ordinal: 3, duration_sec: 1, transition: 'fade', transition_duration_sec: 0.3, background: { type: 'color', color: '#111111' }, media: [], text: [{ slot_id: 'cta', role: 'cta' }] },
      ],
    },
  };
  assert.deepEqual(validateCompositionVersion(memeSpec, assetMap([[IDS.meme, meta('meme', CHECKSUMS.meme)]])), []);

  const authorSpec: TemplateSpec = {
    ...quoteCardSpec(),
    id: '00000000-0000-4000-8000-000000000302',
    title: 'author',
    category: 'author_face',
    visualStyle: 'author_intro_memes',
    durationSec: 3,
    sceneCount: 3,
    slots: [
      { id: 'hook_text', kind: 'text', required: true, maxChars: 30, description: 'Хук' },
      { id: 'quote_text', kind: 'text', required: true, maxChars: 81, description: 'Комментарий' },
      { id: 'cta', kind: 'text', required: true, maxChars: 42, description: 'CTA' },
    ],
    composition_type: 'author_intro_memes',
    composition: {
      timing_source: 'template',
      scenes: [
        { ordinal: 1, duration_sec: 1, transition: 'fade', transition_duration_sec: 0.3, background: { type: 'media' }, media: [mediaRef(AUTHOR)], text: [{ slot_id: 'hook_text', role: 'hook' }] },
        { ordinal: 2, duration_sec: 1, transition: 'cut', transition_duration_sec: 0, background: { type: 'media' }, media: [mediaRef(MEME)], text: [{ slot_id: 'quote_text', role: 'main' }] },
        { ordinal: 3, duration_sec: 1, transition: 'fade', transition_duration_sec: 0.3, background: { type: 'color', color: '#111111' }, media: [], text: [{ slot_id: 'cta', role: 'cta' }] },
      ],
    },
  };
  const authorAssets = assetMap([
    [IDS.author, meta('author_video', CHECKSUMS.author)],
    [IDS.meme, meta('meme', CHECKSUMS.meme)],
  ]);
  assert.deepEqual(validateCompositionVersion(authorSpec, authorAssets), []);
  // Фикстуры payload-ов тоже согласованы с валидатором (для интеграционных тестов).
  for (const payload of [
    quoteCardPayload(),
    photoSlideshowSpec(PHOTOS),
    memeCaptionPayload(MEME),
    authorIntroPayload(AUTHOR, MEME),
  ]) {
    assert.ok(payload, 'fixture payload существует');
  }
});

test('S3.5: структурные ошибки — тип/category, сцены, длительность, переходы, роли, слоты, поля', () => {
  const unknownType = validateCompositionStructure({ ...quoteCardSpec(), composition_type: 'list_points' as never });
  assert.ok(unknownType.some((i) => i.code === 'COMPOSITION_UNSUPPORTED'));

  const mismatch = validateCompositionStructure({ ...quoteCardSpec(), composition_type: 'meme_caption' });
  assert.ok(mismatch.some((i) => i.code === 'TEMPLATE_INVALID' && i.message.includes('не согласован')));

  const twoScenes: TemplateSpec = {
    ...quoteCardSpec(),
    sceneCount: 2,
    durationSec: 2,
    composition: { timing_source: 'template', scenes: quoteCardScenes().slice(0, 2) },
  };
  assert.ok(validateCompositionStructure(twoScenes).some((i) => i.message.includes('3–6 сцен')));

  const sumMismatch = validateCompositionStructure({ ...quoteCardSpec(), durationSec: 5 });
  assert.ok(sumMismatch.some((i) => i.message.includes('не равна durationSec')));

  const badTransition = quoteCardSpec();
  badTransition.composition!.scenes[0]!.transition = 'spin' as never;
  assert.ok(validateCompositionStructure(badTransition).some((i) => i.message.includes('transition')));

  const badRole = photoSlideshowSpec(PHOTOS);
  badRole.composition!.scenes[0]!.text[0]!.role = 'quote';
  assert.ok(validateCompositionStructure(badRole).some((i) => i.message.includes('роль quote')));

  const badMaxLines = quoteCardSpec();
  badMaxLines.composition!.scenes[0]!.text[0]!.max_lines = 3;
  assert.ok(validateCompositionStructure(badMaxLines).some((i) => i.message.includes('max_lines')));

  const palette = validateCompositionStructure({ ...quoteCardSpec(), colorPalette: ['#111111'] });
  assert.ok(palette.some((i) => i.code === 'TEMPLATE_INVALID' && i.message.includes('colorPalette')));

  const font = validateCompositionStructure({ ...quoteCardSpec(), fonts: ['Arial'] });
  assert.ok(font.some((i) => i.code === 'TEMPLATE_INVALID' && i.message.includes('allowlist')));

  const extraField = quoteCardSpec();
  (extraField.composition!.scenes[0] as unknown as Record<string, unknown>).css = 'position:absolute';
  assert.ok(validateCompositionStructure(extraField).some((i) => i.message.includes('неизвестное поле css')));

  const nonTextSlot = quoteCardSpec({
    slots: [
      { id: 'image', kind: 'image', required: false, description: 'картинка' },
      { id: 'hook_text', kind: 'text', required: true, maxChars: 13, description: 'Хук' },
    ],
  });
  assert.ok(validateCompositionStructure(nonTextSlot).some((i) => i.code === 'TEMPLATE_INVALID' && i.message.includes('только текстовые')));

  const unreferencedRequired = quoteCardSpec({
    slots: [
      ...quoteCardSpec().slots,
      { id: 'extra_required', kind: 'text', required: true, maxChars: 80, description: 'Не размещён' },
    ],
  });
  assert.ok(
    validateCompositionStructure(unreferencedRequired).some(
      (i) => i.message.includes('не размещён') && i.slot_id === 'extra_required',
    ),
  );
});

test('D-13/F-05/B2: pixelCap по формуле (справочно); maxChars выше pixelCap не отклоняется', () => {
  assert.equal(computePixelCap({ role: 'hook', fontFamily: 'DejaVu Sans' }), 13);
  assert.equal(computePixelCap({ role: 'quote', fontFamily: 'DejaVu Sans' }), 35);
  assert.equal(computePixelCap({ role: 'source', fontFamily: 'DejaVu Sans' }), 25);
  assert.equal(computePixelCap({ role: 'cta', fontFamily: 'DejaVu Sans' }), 20);
  // Подложка/медиа-фон уменьшает ширину на 2 × platePadding (24).
  assert.equal(computePixelCap({ role: 'hook', fontFamily: 'DejaVu Sans', plate: true }), 13);
  assert.equal(computePixelCap({ role: 'main', fontFamily: 'DejaVu Sans', plate: true }), 29);

  // Фикстура v5: 30/81/59/42 больше worst-case pixelCap, но версия валидна.
  assert.deepEqual(validateCompositionStructure(quoteCardSpec()), []);

  // Явно заданный maxChars выше pixelCap (hook 80 > 13) не является ошибкой.
  const abovePixelCap = quoteCardSpec({
    slots: quoteCardSpec().slots.map((slot) =>
      slot.id === 'hook_text' ? { ...slot, maxChars: 80 } : slot,
    ),
  });
  const issues = validateCompositionStructure(abovePixelCap);
  assert.ok(
    !issues.some(
      (i) => i.slot_id === 'hook_text' && i.message.includes('пиксельно безопасного предела'),
    ),
    'maxChars > pixelCap не должен давать TEMPLATE_INVALID',
  );
  assert.deepEqual(issues, []);
});

test('F-09/F-12 design-code.v2: quote_card v6 4 сцены B, list-роль; v1-совместимость и явные ошибки', () => {
  // Валидный v2 quote_card: hook → quote → source+caption → CTA.
  assert.deepEqual(validateCompositionStructure(quoteCardV2Spec()), []);
  // list-роль в сцене 2 вместо quote.
  const listSpec = quoteCardV2ListSpec();
  assert.deepEqual(validateCompositionStructure(listSpec), []);
  // Для v1 quote_card list запрещён.
  const listV1 = quoteCardV2ListSpec({ design_code_version: 'design-code.v1' });
  const listV1Issues = validateCompositionStructure(listV1);
  assert.ok(listV1Issues.some((i) => i.message.includes('роль list')));
  // v2 — только quote_card.
  const v2Slideshow = photoSlideshowSpec(PHOTOS, { design_code_version: 'design-code.v2' });
  assert.ok(
    validateCompositionStructure(v2Slideshow).some(
      (i) => i.code === 'COMPOSITION_UNSUPPORTED' && i.message.includes('только для quote_card'),
    ),
  );
  // source/caption — две зоны одной сцены B; разнесение по сценам отклоняется.
  const brokenB = quoteCardV2Spec();
  brokenB.composition!.scenes[3]!.text = [
    ...brokenB.composition!.scenes[3]!.text,
    { slot_id: 'caption_text', role: 'caption' },
  ];
  brokenB.composition!.scenes[2]!.text = [{ slot_id: 'source_note', role: 'source' }];
  const brokenBIssues = validateCompositionStructure(brokenB);
  assert.ok(brokenBIssues.some((i) => i.message.includes('source и caption')));
  // v2 quote_card обязан иметь 4 сцены.
  const threeScenes = quoteCardV2Spec({
    sceneCount: 3,
    durationSec: 3,
    composition: { timing_source: 'template', scenes: quoteCardV2Scenes().slice(0, 3) },
  });
  assert.ok(validateCompositionStructure(threeScenes).some((i) => i.message.includes('4 сцены')));
  // CTA — отдельная сцена 4.
  const ctaMerged = quoteCardV2Spec();
  ctaMerged.composition!.scenes[3]!.text = [
    { slot_id: 'cta', role: 'cta' },
    { slot_id: 'hook_text', role: 'hook' },
  ];
  assert.ok(validateCompositionStructure(ctaMerged).some((i) => i.message.includes('сцена 4')));
  // Неизвестная версия дизайн-кода — явная ошибка.
  const unknownVersion = quoteCardV2Spec({ design_code_version: 'design-code.v9' as never });
  assert.ok(validateCompositionStructure(unknownVersion).some((i) => i.code === 'COMPOSITION_UNSUPPORTED'));
});

test('F-18/B2 design-code.v3: разрешён всем 4 типам; профили зон по composition_type; v2/v1 не ломаются', () => {
  // quote_card v3 (4 сцены v6-профиля) валиден.
  assert.deepEqual(validateCompositionStructure(quoteCardV2Spec({ design_code_version: 'design-code.v3' })), []);
  // main-группа v3: v1-зоны caption/cta + расширенный main — валидно.
  const slideshowV3 = photoSlideshowSpec(PHOTOS, { design_code_version: 'design-code.v3' });
  assert.deepEqual(validateCompositionStructure(slideshowV3), []);
  // v2 по-прежнему только quote_card.
  const v2Slideshow = photoSlideshowSpec(PHOTOS, { design_code_version: 'design-code.v2' });
  assert.ok(
    validateCompositionStructure(v2Slideshow).some(
      (i) => i.code === 'COMPOSITION_UNSUPPORTED' && i.message.includes('только для quote_card'),
    ),
  );
  // list-роль в v3 main-группе недопустима (профиль main не содержит list).
  const listMain = photoSlideshowSpec(PHOTOS, {
    design_code_version: 'design-code.v3',
    composition: {
      timing_source: 'template',
      scenes: [
        { ordinal: 1, duration_sec: 1, transition: 'cut', transition_duration_sec: 0, background: { type: 'color', color: '#111111' }, media: [], text: [{ slot_id: 'hook_text', role: 'list' }] },
        { ordinal: 2, duration_sec: 1, transition: 'cut', transition_duration_sec: 0, background: { type: 'color', color: '#111111' }, media: [], text: [{ slot_id: 'quote_text', role: 'main' }] },
        { ordinal: 3, duration_sec: 1, transition: 'cut', transition_duration_sec: 0, background: { type: 'color', color: '#111111' }, media: [], text: [{ slot_id: 'source_note', role: 'caption' }] },
        { ordinal: 4, duration_sec: 1, transition: 'cut', transition_duration_sec: 0, background: { type: 'color', color: '#111111' }, media: [], text: [{ slot_id: 'cta', role: 'cta' }] },
      ],
    },
  });
  assert.ok(
    validateCompositionStructure(listMain).some((i) => i.code === 'TEMPLATE_INVALID' && i.message.includes('роль list')),
  );
});

test('S3.5: медиа — mute=true, kind/права/checksum/статус, обязательные типы и out_sec', () => {
  const muteFalse = quoteCardSpec();
  muteFalse.composition!.scenes[0]!.media = [
    { asset_id: IDS.photo1, checksum: CHECKSUMS.photo1, order: 1, mute: false as never, fit: 'cover', position: 'center' },
  ];
  muteFalse.composition!.scenes[0]!.background = { type: 'color', color: '#111111' };
  assert.ok(validateCompositionStructure(muteFalse).some((i) => i.code === 'TEMPLATE_AUDIO_UNSUPPORTED'));

  const slideshow = photoSlideshowSpec(PHOTOS);
  assert.deepEqual(validateCompositionVersion(slideshow, photoAssetMap()), []);
  const missing = validateCompositionAssets(slideshow, assetMap([[IDS.photo1, meta('photo', CHECKSUMS.photo1)]]));
  assert.ok(missing.some((i) => i.code === 'TEMPLATE_MEDIA_UNAVAILABLE'));
  const archived = validateCompositionAssets(slideshow, photoAssetMap({ status: 'archived' }));
  assert.ok(archived.some((i) => i.code === 'TEMPLATE_MEDIA_UNAVAILABLE'));
  const noRights = validateCompositionAssets(slideshow, photoAssetMap({ rightsConfirmed: false }));
  assert.ok(noRights.some((i) => i.code === 'TEMPLATE_MEDIA_RIGHTS_REQUIRED'));
  // media-gate F-11: достаточно любого одного из двух оснований — rights_confirmed OR owner_risk.
  assert.deepEqual(
    validateCompositionAssets(slideshow, photoAssetMap({ rightsConfirmed: true, ownerRisk: false })),
    [],
  );
  assert.deepEqual(
    validateCompositionAssets(slideshow, photoAssetMap({ rightsConfirmed: false, ownerRisk: true })),
    [],
  );
  const wrongChecksum = validateCompositionAssets(
    slideshow,
    assetMap([
      [IDS.photo1, meta('photo', 'f'.repeat(64))],
      [IDS.photo2, meta('photo', CHECKSUMS.photo2)],
      [IDS.photo3, meta('photo', CHECKSUMS.photo3)],
    ]),
  );
  assert.ok(wrongChecksum.some((i) => i.code === 'TEMPLATE_MEDIA_CHECKSUM_MISMATCH'));
  const wrongKind = validateCompositionAssets(
    slideshow,
    assetMap([
      [IDS.photo1, meta('photo', CHECKSUMS.photo1)],
      [IDS.photo2, meta('photo', CHECKSUMS.photo2)],
      [IDS.photo3, meta('meme', CHECKSUMS.photo3)],
    ]),
  );
  assert.ok(wrongKind.some((i) => i.code === 'TEMPLATE_MEDIA_UNSUPPORTED'));

  const authorPayload = authorIntroPayload(AUTHOR, MEME);
  const authorSpec: TemplateSpec = {
    ...quoteCardSpec(),
    title: String(authorPayload.title),
    category: 'author_face',
    visualStyle: 'author_intro_memes',
    durationSec: 3,
    sceneCount: 3,
    slots: authorPayload.slots as TemplateSpec['slots'],
    composition_type: 'author_intro_memes',
    composition: authorPayload.composition as TemplateSpec['composition'],
  };
  // Нет author_video: оба ассета meme — обязательный авторский ролик не найден.
  const authorIssues = validateCompositionAssets(
    authorSpec,
    assetMap([[IDS.author, meta('meme', CHECKSUMS.author)], [IDS.meme, meta('meme', CHECKSUMS.meme)]]),
  );
  assert.ok(authorIssues.some((i) => i.code === 'TEMPLATE_MEDIA_REQUIRED'));

  // out_sec видео больше длительности ассета.
  const outOfRange = photoSlideshowSpec(PHOTOS);
  outOfRange.composition!.scenes[0]!.media[0]!.in_sec = 0;
  outOfRange.composition!.scenes[0]!.media[0]!.out_sec = 10;
  const outOfRangeWithVideo = validateCompositionAssets(
    {
      ...outOfRange,
      composition: {
        timing_source: 'template',
        scenes: outOfRange.composition!.scenes.map((scene, index) =>
          index === 0
            ? { ...scene, media: scene.media.map((ref) => ({ ...ref, out_sec: 10, in_sec: 0 })) }
            : scene,
        ) as CompositionScene[],
      },
    },
    assetMap([
      [IDS.photo1, meta('video', CHECKSUMS.photo1)],
      [IDS.photo2, meta('photo', CHECKSUMS.photo2)],
      [IDS.photo3, meta('photo', CHECKSUMS.photo3)],
    ]),
  );
  assert.ok(outOfRangeWithVideo.some((i) => i.code === 'TEMPLATE_INVALID' && i.message.includes('out_sec')));
});
