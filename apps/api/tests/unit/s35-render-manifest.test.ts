import test from 'node:test';
import assert from 'node:assert/strict';
import {
  LIST_SPEC,
  RENDERER_BUNDLE_VERSION,
  RENDER_MANIFEST_V2_ALLOWED_OPERATIONS,
  listHangingIndentPx,
  type RenderManifestV2,
  type StoryboardV1,
  type TemplateSpec,
} from '@reels/contracts';
import {
  ManifestBuildError,
  buildRenderManifestV2,
  renderEngineForManifest,
  validateRenderManifestV2,
} from '../../src/media/render-manifest';
import type { CompositionAssetMap } from '../../src/media/composition';
import {
  photoSlideshowSpec,
  quoteCardSpec,
  quoteCardV2ListSpec,
  quoteCardV2Spec,
  type MediaAssetRef,
} from '../support/s35-fixtures';

const PHOTOS: MediaAssetRef[] = [
  { id: '00000000-0000-4000-8000-000000000201', checksum: 'a'.repeat(64) },
  { id: '00000000-0000-4000-8000-000000000202', checksum: 'b'.repeat(64) },
  { id: '00000000-0000-4000-8000-000000000203', checksum: 'c'.repeat(64) },
];

const photoAssets: CompositionAssetMap = new Map(
  PHOTOS.map((asset) => [
    asset.id,
    {
      kind: 'photo' as const,
      status: 'active' as const,
      rightsConfirmed: true,
      checksum: asset.checksum,
      durationSec: null,
    },
  ]),
);

function storyboardFor(count: number, slots: Array<[string, number, string]>): StoryboardV1 {
  return {
    template_id: 't1',
    template_version: 'v3',
    scenes: Array.from({ length: count }, (_, index) => ({
      ordinal: index + 1,
      start_sec: index,
      duration_sec: 1,
      visual_kind: 'text' as const,
      visual_note: 'текст',
    })),
    slots: slots.map(([slot_id, scene_ordinal, content]) => ({ slot_id, scene_ordinal, content })),
  };
}

const quoteStoryboard = storyboardFor(4, [
  ['hook_text', 1, 'Короткий хук'],
  ['quote_text', 2, 'Цитата для проверки'],
  ['source_note', 3, 'Источник'],
  ['cta', 4, 'Напиши'],
]);

function buildQuote(music: RenderManifestV2['music'] = null, spec: TemplateSpec = quoteCardSpec()): RenderManifestV2 {
  return buildRenderManifestV2({
    draftVersionId: 'dv-1',
    jobId: 'job-1',
    spec,
    storyboard: quoteStoryboard,
    music,
    assets: new Map(),
  });
}

test('RenderManifest v2: состав, тайминги, слоты, safe zones, allowlist и checksum', () => {
  const manifest = buildQuote();
  assert.equal(manifest.schema_version, 'render-manifest.v2');
  assert.equal(manifest.engine, 'remotion');
  assert.equal(manifest.composition_type, 'quote_card');
  assert.equal(manifest.design_code_version, 'design-code.v1');
  assert.equal(manifest.bundle_version, RENDERER_BUNDLE_VERSION);
  assert.equal(manifest.timing_source, 'template');
  assert.equal(manifest.draft_version_id, 'dv-1');
  assert.equal(manifest.job_id, 'job-1');
  assert.deepEqual(manifest.output, {
    aspect_ratio: '9:16',
    width: 1080,
    height: 1920,
    fps: 30,
    max_duration_sec: 30,
    video_codec: 'h264',
  });
  assert.deepEqual(manifest.safe_zones, { top_px: 250, bottom_px: 350, side_px: 60 });
  assert.deepEqual(manifest.fonts, ['DejaVu Sans']);
  assert.deepEqual(manifest.color_palette, ['#111111', '#ffffff', '#ffb703']);
  assert.equal(manifest.scenes.length, 4);
  assert.deepEqual(
    manifest.scenes.map((scene) => [scene.ordinal, scene.start_sec, scene.duration_sec]),
    [
      [1, 0, 1],
      [2, 1, 1],
      [3, 2, 1],
      [4, 3, 1],
    ],
  );
  for (const scene of manifest.scenes) {
    assert.equal(scene.transition, 'fade');
    assert.equal(scene.transition_duration_sec, 0.3);
    assert.equal(scene.background.type, 'color');
    assert.deepEqual(scene.media, []);
  }
  assert.deepEqual(manifest.scenes.map((scene) => scene.text[0]!.slot_id), ['hook_text', 'quote_text', 'source_note', 'cta']);
  assert.deepEqual(manifest.scenes.map((scene) => scene.text[0]!.role), ['hook', 'quote', 'source', 'cta']);
  assert.equal(manifest.scenes[0]!.text[0]!.content, 'Короткий хук');
  assert.equal(manifest.scenes[0]!.text[0]!.color, '#ffffff');
  assert.equal(manifest.scenes[0]!.text[0]!.plate, null);
  assert.equal(manifest.scenes[0]!.text[0]!.layout.font_family, 'DejaVu Sans');
  assert.equal(manifest.scenes[0]!.text[0]!.layout.fits, true);
  assert.equal(manifest.variants.without_music, true);
  assert.equal(manifest.variants.with_music, false);
  assert.equal(manifest.music, null);
  assert.deepEqual(manifest.allowed_operations, [...RENDER_MANIFEST_V2_ALLOWED_OPERATIONS]);
  assert.match(manifest.checksum, /^[0-9a-f]{64}$/);
  assert.deepEqual(validateRenderManifestV2(manifest), { ok: true, issues: [] });
});

test('RenderManifest v2: детерминированный checksum; музыка включает with_music', () => {
  const a = buildQuote();
  const b = buildQuote();
  assert.equal(a.checksum, b.checksum);
  assert.deepEqual(a, b);
  const withMusic = buildQuote({
    track_id: 'track-1',
    storage_key: 'media/music/profile/track.mp3',
    checksum: 'd'.repeat(64),
    title: 'Трек',
    duration_sec: 15,
  });
  assert.equal(withMusic.variants.with_music, true);
  assert.equal(withMusic.music?.track_id, 'track-1');
  assert.notEqual(withMusic.checksum, a.checksum);
  assert.deepEqual(validateRenderManifestV2(withMusic), { ok: true, issues: [] });
  // Другой draft_version_id меняет checksum.
  const other = buildRenderManifestV2({
    draftVersionId: 'dv-2',
    jobId: 'job-1',
    spec: quoteCardSpec(),
    storyboard: quoteStoryboard,
    music: null,
    assets: new Map(),
  });
  assert.notEqual(other.checksum, a.checksum);
});

test('RenderManifest v2: медиа из конфига, plate на фото-фоне, kind/checksum/mute', () => {
  const spec = photoSlideshowSpec(PHOTOS);
  const storyboard = storyboardFor(4, [
    ['hook_text', 1, 'Хук'],
    ['quote_text', 2, 'Текст слайда'],
    ['source_note', 3, 'Подпись'],
    ['cta', 4, 'CTA'],
  ]);
  const manifest = buildRenderManifestV2({
    draftVersionId: 'dv-1',
    jobId: 'job-1',
    spec,
    storyboard,
    music: null,
    assets: photoAssets,
  });
  assert.equal(manifest.composition_type, 'photo_slideshow');
  assert.equal(manifest.scenes[0]!.media.length, 1);
  assert.equal(manifest.scenes[0]!.media[0]!.kind, 'photo');
  assert.equal(manifest.scenes[0]!.media[0]!.checksum, PHOTOS[0]!.checksum);
  assert.equal(manifest.scenes[0]!.media[0]!.mute, true);
  assert.equal(manifest.scenes[0]!.background.type, 'media');
  assert.equal(manifest.scenes[0]!.text[0]!.plate?.color, '#000000');
  assert.ok(manifest.scenes[0]!.text[0]!.color);
  assert.equal(manifest.scenes[3]!.background.type, 'color');
  assert.equal(manifest.scenes[3]!.text[0]!.plate, null);
  assert.deepEqual(validateRenderManifestV2(manifest), { ok: true, issues: [] });
});

test('F-09/F-12 RenderManifest v2: design-code.v2, source/caption B, list-роль; v1 сохранён', () => {
  const v2Storyboard = storyboardFor(4, [
    ['hook_text', 1, 'Короткий хук'],
    ['quote_text', 2, 'Цитата на длинную тему: кириллица, переносы и безопасные зоны'],
    ['source_note', 3, 'Источник'],
    ['caption_text', 3, 'Подпись к источнику'],
    ['cta', 4, 'Напиши'],
  ]);
  const manifest = buildRenderManifestV2({
    draftVersionId: 'dv-v2',
    jobId: 'job-v2',
    spec: quoteCardV2Spec(),
    storyboard: v2Storyboard,
    music: null,
    assets: new Map(),
  });
  assert.equal(manifest.design_code_version, 'design-code.v2');
  assert.equal(manifest.composition_type, 'quote_card');
  assert.equal(manifest.scenes.length, 4);
  assert.deepEqual(manifest.scenes[2]!.text.map((text) => text.role), ['source', 'caption']);
  assert.equal(manifest.scenes[2]!.text[0]!.layout.font_size_px >= 42, true);
  assert.equal(manifest.scenes[2]!.text[1]!.layout.font_size_px >= 42, true);
  assert.equal(manifest.scenes[1]!.text[0]!.max_lines, 6);
  assert.equal(manifest.scenes[3]!.text[0]!.max_lines, 3);
  assert.deepEqual(validateRenderManifestV2(manifest), { ok: true, issues: [] });

  // list-роль: нумерация/отступ в layout; манифест валиден.
  const listStoryboard = storyboardFor(4, [
    ['hook_text', 1, 'Список'],
    ['list_text', 2, 'Внимание к себе\nГраницы\nПросьба о помощи'],
    ['source_note', 3, 'Источник'],
    ['caption_text', 3, 'Подпись'],
    ['cta', 4, 'Напиши'],
  ]);
  const listManifest = buildRenderManifestV2({
    draftVersionId: 'dv-list',
    jobId: 'job-list',
    spec: quoteCardV2ListSpec(),
    storyboard: listStoryboard,
    music: null,
    assets: new Map(),
  });
  const listText = listManifest.scenes[1]!.text[0]!;
  assert.equal(listText.role, 'list');
  assert.deepEqual(listText.layout.list?.items.map((item) => item.marker), ['1.', '2.', '3.']);
  const listIndent = listText.layout.list?.hanging_indent_px ?? 0;
  assert.ok(listIndent >= LIST_SPEC.hangingIndentPx);
  assert.equal(
    listIndent,
    listHangingIndentPx({
      fontFamily: listText.layout.font_family,
      fontWeight: listText.layout.font_weight,
      fontSizePx: listText.layout.font_size_px,
    }),
  );
  assert.match(listText.layout.lines[0] ?? '', /^1\. /);
  assert.deepEqual(validateRenderManifestV2(listManifest), { ok: true, issues: [] });

  // Шесть пунктов — TEXT_OVERFLOW до рендера (без молчаливой обрезки).
  const tooManyStoryboard = storyboardFor(4, [
    ['hook_text', 1, 'Список'],
    ['list_text', 2, 'Один\nДва\nТри\nЧетыре\nПять\nШесть'],
    ['source_note', 3, 'Источник'],
    ['caption_text', 3, 'Подпись'],
    ['cta', 4, 'Напиши'],
  ]);
  assert.throws(
    () =>
      buildRenderManifestV2({
        draftVersionId: 'dv-list-overflow',
        jobId: 'job-list-overflow',
        spec: quoteCardV2ListSpec(),
        storyboard: tooManyStoryboard,
        music: null,
        assets: new Map(),
      }),
    (error: unknown) => error instanceof ManifestBuildError && error.code === 'TEXT_OVERFLOW',
  );

  // v2 — только quote_card.
  assert.throws(
    () =>
      buildRenderManifestV2({
        draftVersionId: 'dv-v2-bad',
        jobId: 'job-v2-bad',
        spec: photoSlideshowSpec(PHOTOS, { design_code_version: 'design-code.v2' }),
        storyboard: storyboardFor(4, [
          ['hook_text', 1, 'Хук'],
          ['quote_text', 2, 'Текст'],
          ['source_note', 3, 'Подпись'],
          ['cta', 4, 'CTA'],
        ]),
        music: null,
        assets: photoAssets,
      }),
    (error: unknown) => error instanceof ManifestBuildError && error.code === 'COMPOSITION_UNSUPPORTED',
  );
});

test('F-18/B2 RenderManifest v2: design-code.v3 для quote_card и main-группы; профили зон/resolver едины; v2 сохранён', () => {
  const v3Storyboard = storyboardFor(4, [
    ['hook_text', 1, 'Как начать разговор'],
    ['quote_text', 2, 'Цитата на длинную тему: кириллица, переносы и безопасные зоны'],
    ['source_note', 3, 'Источник'],
    ['caption_text', 3, 'Подпись к источнику'],
    ['cta', 4, 'Напиши'],
  ]);
  const quoteV3 = buildRenderManifestV2({
    draftVersionId: 'dv-v3',
    jobId: 'job-v3',
    spec: quoteCardV2Spec({ design_code_version: 'design-code.v3' }),
    storyboard: v3Storyboard,
    music: null,
    assets: new Map(),
  });
  assert.equal(quoteV3.design_code_version, 'design-code.v3');
  assert.equal(quoteV3.composition_type, 'quote_card');
  assert.equal(quoteV3.scenes[1]!.text[0]!.max_lines, 6);
  assert.deepEqual(quoteV3.scenes[2]!.text.map((text) => text.role), ['source', 'caption']);
  assert.deepEqual(quoteV3.scenes[2]!.text[0]!.layout.lines.length >= 1, true);
  assert.deepEqual(validateRenderManifestV2(quoteV3), { ok: true, issues: [] });

  const mainV3 = buildRenderManifestV2({
    draftVersionId: 'dv-v3-main',
    jobId: 'job-v3-main',
    spec: photoSlideshowSpec(PHOTOS, { design_code_version: 'design-code.v3' }),
    storyboard: storyboardFor(4, [
      ['hook_text', 1, 'Хук'],
      ['quote_text', 2, 'Текст'],
      ['source_note', 3, 'Подпись'],
      ['cta', 4, 'ЦТА'],
    ]),
    music: null,
    assets: photoAssets,
  });
  assert.equal(mainV3.composition_type, 'photo_slideshow');
  assert.equal(mainV3.design_code_version, 'design-code.v3');
  // main-группа: caption/cta — v1-зоны, hook/main — v3 (больше строк).
  assert.equal(mainV3.scenes[1]!.text[0]!.max_lines, 6);
  assert.equal(mainV3.scenes[2]!.text[0]!.layout.font_size_px >= 42, true);
  assert.deepEqual(validateRenderManifestV2(mainV3), { ok: true, issues: [] });
});

test('F-18 residual RenderManifest v2: design-code.v4 для main-группы — hook 60/72, caption 80/42, CTA 60/48; v4 принимается', () => {
  const baseSpec = photoSlideshowSpec(PHOTOS);
  const v4Slots = baseSpec.slots.map((slot) => ({
    ...slot,
    maxChars:
      slot.id === 'hook_text'
        ? 60
        : slot.id === 'quote_text'
          ? 120
          : slot.id === 'source_note'
            ? 80
            : slot.id === 'cta'
              ? 60
              : slot.maxChars,
  }));
  const mainV4 = buildRenderManifestV2({
    draftVersionId: 'dv-v4-main',
    jobId: 'job-v4-main',
    spec: photoSlideshowSpec(PHOTOS, { design_code_version: 'design-code.v4', slots: v4Slots }),
    storyboard: storyboardFor(4, [
      ['hook_text', 1, 'Как реагировать на буллинг в школе и поддержать ребёнка дома'],
      ['quote_text', 2, 'Просить о поддержке — не слабость: назови чувство словами, выбери человека, которому доверяешь, и попроси помощи сейчас.'],
      ['source_note', 3, 'Как реагировать на буллинг: спокойно поговорите с ребёнком и защитите его прямо!'],
      ['cta', 4, 'Напишите мне, если хотите обсудить и помочь ребёнку в школе!'],
    ]),
    music: null,
    assets: photoAssets,
  });
  assert.equal(mainV4.composition_type, 'photo_slideshow');
  assert.equal(mainV4.design_code_version, 'design-code.v4');
  assert.equal(mainV4.scenes[0]!.text[0]!.max_lines, 4);
  assert.equal(mainV4.scenes[1]!.text[0]!.max_lines, 6);
  assert.equal(mainV4.scenes[2]!.text[0]!.max_lines, 4);
  assert.equal(mainV4.scenes[3]!.text[0]!.max_lines, 3);
  assert.ok(mainV4.scenes[0]!.text[0]!.layout.font_size_px >= 72);
  assert.ok(mainV4.scenes[1]!.text[0]!.layout.font_size_px >= 48);
  assert.ok(mainV4.scenes[2]!.text[0]!.layout.font_size_px >= 42);
  assert.ok(mainV4.scenes[3]!.text[0]!.layout.font_size_px >= 48);
  assert.deepEqual(validateRenderManifestV2(mainV4), { ok: true, issues: [] });
  // Лимит maxLines уже, чем v3, но max-текст 80/42 проходит; невалидная версия по-прежнему отклоняется.
  assert.throws(
    () =>
      buildRenderManifestV2({
        draftVersionId: 'dv-bad-version',
        jobId: 'job-bad-version',
        spec: { ...photoSlideshowSpec(PHOTOS), design_code_version: 'design-code.v999' as never },
        storyboard: storyboardFor(4, [
          ['hook_text', 1, 'Хук'],
          ['quote_text', 2, 'Текст'],
          ['source_note', 3, 'Подпись'],
          ['cta', 4, 'ЦТА'],
        ]),
        music: null,
        assets: photoAssets,
      }),
    (error: unknown) => error instanceof ManifestBuildError && error.code === 'TEMPLATE_INVALID',
  );
});

test('F-05/B2: финальная layoutText-проверка ловит переполнение в пределах maxChars', () => {
  const overflowWithinBudget = () =>
    buildRenderManifestV2({
      draftVersionId: 'dv-1',
      jobId: 'job-1',
      spec: quoteCardSpec(),
      storyboard: storyboardFor(4, [
        // 30 символов <= maxChars hook 30, но широкие глифы не помещаются.
        ['hook_text', 1, 'ш'.repeat(30)],
        ['quote_text', 2, 'Цитата'],
        ['cta', 4, 'CTA'],
      ]),
      music: null,
      assets: new Map(),
    });
  assert.throws(overflowWithinBudget, (error: unknown) => {
    return (
      error instanceof ManifestBuildError &&
      error.code === 'TEXT_OVERFLOW' &&
      error.sceneOrdinal === 1 &&
      error.slotId === 'hook_text' &&
      error.message.includes('не помещается')
    );
  });
});

test('RenderManifest v2: переполнение/недопустимые глифы — явные ошибки до рендера', () => {
  const overflow = () =>
    buildRenderManifestV2({
      draftVersionId: 'dv-1',
      jobId: 'job-1',
      spec: quoteCardSpec(),
      storyboard: storyboardFor(4, [
        ['hook_text', 1, 'х'.repeat(81)],
        ['quote_text', 2, 'Цитата'],
        ['cta', 4, 'CTA'],
      ]),
      music: null,
      assets: new Map(),
    });
  assert.throws(overflow, (error: unknown) => {
    return error instanceof ManifestBuildError && error.code === 'TEXT_OVERFLOW';
  });

  const glyph = () =>
    buildRenderManifestV2({
      draftVersionId: 'dv-1',
      jobId: 'job-1',
      spec: quoteCardSpec(),
      storyboard: storyboardFor(4, [
        ['hook_text', 1, 'Хук 😀'],
        ['quote_text', 2, 'Цитата'],
        ['cta', 4, 'CTA'],
      ]),
      music: null,
      assets: new Map(),
    });
  assert.throws(glyph, (error: unknown) => {
    return error instanceof ManifestBuildError && error.code === 'TEMPLATE_INVALID';
  });
});

test('движок выбирается по версии манифеста; v2-валидатор ловит подмену/невалидные поля', () => {
  const manifest = buildQuote();
  assert.equal(renderEngineForManifest(manifest), 'remotion');
  assert.equal(renderEngineForManifest({ schema_version: 'render-manifest.v1' }), 'ffmpeg');
  assert.equal(renderEngineForManifest({ schema_version: 'render-manifest.v9' }), null);
  assert.equal(renderEngineForManifest(null), null);

  const tampered: RenderManifestV2 = {
    ...manifest,
    scenes: manifest.scenes.map((scene, index) =>
      index === 0 ? { ...scene, media: [{ asset_id: '00000000-0000-4000-8000-000000000201', kind: 'photo', checksum: 'a'.repeat(64), order: 1, mute: false as never, fit: 'cover', position: 'center' }] } : scene,
    ),
  };
  const tamperedValidation = validateRenderManifestV2(tampered);
  assert.equal(tamperedValidation.ok, false);
  assert.ok(tamperedValidation.issues.some((i) => i.code === 'TEMPLATE_AUDIO_UNSUPPORTED'));
  assert.ok(tamperedValidation.issues.some((i) => i.code === 'MANIFEST_INVALID' && i.message.includes('checksum')));

  const unknownVersion = validateRenderManifestV2({ ...manifest, schema_version: 'render-manifest.v9' });
  assert.equal(unknownVersion.ok, false);
  assert.equal(unknownVersion.issues[0]!.code, 'MANIFEST_INVALID');

  const forbiddenKey = validateRenderManifestV2({ ...manifest, command: 'rm -rf /' });
  assert.equal(forbiddenKey.ok, false);
  assert.ok(forbiddenKey.issues.some((i) => i.message.includes('Запрещённое поле')));

  const wrongEngine = validateRenderManifestV2({ ...manifest, engine: 'ffmpeg' });
  assert.equal(wrongEngine.ok, false);
  assert.ok(wrongEngine.issues.some((i) => i.message.includes('engine')));
});
