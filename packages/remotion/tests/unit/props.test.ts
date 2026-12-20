import test from 'node:test';
import assert from 'node:assert/strict';
import { DESIGN_CODE_V4_VERSION, TEXT_ZONE_SPECS, type RenderManifestV2 } from '@reels/contracts';
import { buildCompositionProps } from '../../src/props';
import { CompositionPropsError, type RenderMediaFileInput } from '../../src/types';
import {
  AUTHOR_VIDEO_FILE,
  MEME_FILE,
  PHOTO_FILES,
  UUID,
  authorIntroManifest,
  makeManifest,
  makeScene,
  mediaRef,
  memeCaptionManifest,
  photoSlideshowManifest,
  quoteCardManifest,
  textSlot,
} from '../support/fixtures';

function expectCode(fn: () => unknown, code: string): void {
  try {
    fn();
  } catch (error) {
    assert.ok(error instanceof CompositionPropsError, `ожидалась CompositionPropsError, получено ${String(error)}`);
    assert.equal(error.code, code);
    return;
  }
  assert.fail(`ожидалась ошибка ${code}`);
}

test('props quote_card: 4 сцены, тайминги/переходы, зоны design-code, без медиа', () => {
  const { manifest, media } = quoteCardManifest();
  const props = buildCompositionProps(manifest, media);
  assert.equal(props.render_props_version, 'remotion-props.v1');
  assert.equal(props.composition_type, 'quote_card');
  assert.equal(props.composition_id, 'quote_card');
  assert.equal(props.width, 1080);
  assert.equal(props.height, 1920);
  assert.equal(props.fps, 30);
  assert.equal(props.duration_in_frames, 120);
  assert.deepEqual(
    props.scenes.map((scene) => [scene.start_frame, scene.duration_frames]),
    [
      [0, 30],
      [30, 30],
      [60, 30],
      [90, 30],
    ],
  );
  // fade 0.3с = 9 кадров; предыдущая сцена остаётся под входящей.
  assert.deepEqual(
    props.scenes.map((scene) => scene.display_frames),
    [39, 39, 39, 30],
  );
  assert.deepEqual(
    props.scenes.map((scene) => [scene.enter_transition, scene.enter_transition_duration_frames]),
    [
      ['cut', 0],
      ['fade', 9],
      ['fade', 9],
      ['fade', 9],
    ],
  );
  assert.equal(props.scenes[0]!.texts[0]!.zone.y, TEXT_ZONE_SPECS.hook.y);
  assert.equal(props.scenes[1]!.texts[0]!.zone.y, TEXT_ZONE_SPECS.quote.y);
  assert.equal(props.scenes[1]!.texts[0]!.max_lines, TEXT_ZONE_SPECS.quote.maxLines);
  assert.equal(props.scenes[1]!.texts[0]!.align, 'center');
  assert.equal(props.scenes[0]!.texts[0]!.align, 'flex-start');
  assert.equal(props.scenes[0]!.texts[0]!.plate, null);
  assert.ok(props.scenes[0]!.texts[0]!.lines.length >= 1);
  assert.equal(props.scenes[0]!.texts[0]!.plate_padding_px, 24);
  assert.equal(props.checksum, manifest.checksum);
});

test('props photo_slideshow: 3 фото, media/скрим, Ken Burns по умолчанию, CTA на цветном фоне', () => {
  const { manifest, media } = photoSlideshowManifest();
  const props = buildCompositionProps(manifest, media);
  assert.equal(props.composition_id, 'photo_slideshow');
  assert.equal(props.duration_in_frames, 120);
  assert.equal(props.scenes[0]!.media.length, 1);
  const segment = props.scenes[0]!.media[0]!;
  assert.equal(segment.asset_id, UUID.photo1);
  assert.equal(segment.media_type, 'image');
  assert.equal(segment.src, `media/media-${UUID.photo1}.png`);
  assert.equal(segment.start_frame, 0);
  // Сцена 1 остаётся под fade-входом сцены 2 (9 кадров): медиа держится всё окно.
  assert.equal(props.scenes[0]!.display_frames, 39);
  assert.equal(segment.duration_frames, 39);
  assert.deepEqual(segment.ken_burns, { scale_from: 1, scale_to: 1.06 });
  assert.equal(props.scenes[0]!.texts[0]!.plate?.color, '#000000');
  assert.equal(props.scenes[3]!.media.length, 0);
  assert.equal(props.scenes[3]!.background.type, 'color');
  assert.deepEqual(
    props.scenes.slice(0, 3).map((scene) => scene.media[0]!.src),
    PHOTO_FILES.map((file) => `media/media-${file.asset_id}.png`),
  );
});

test('props meme_caption: видео-мем определяется по расширению, mute не влияет на props', () => {
  const base = memeCaptionManifest();
  const videoFile: RenderMediaFileInput = {
    asset_id: UUID.meme,
    kind: 'meme',
    checksum: MEME_FILE.checksum,
    file_path: 'virtual/meme.mp4',
    duration_sec: 2,
  };
  const manifest = {
    ...base.manifest,
    scenes: base.manifest.scenes.map((scene) =>
      scene.media.length > 0
        ? { ...scene, media: scene.media.map((ref) => ({ ...ref })) }
        : scene,
    ),
  } as RenderManifestV2;
  const props = buildCompositionProps(manifest, [videoFile]);
  assert.equal(props.composition_type, 'meme_caption');
  assert.equal(props.scenes[0]!.media[0]!.media_type, 'video');
  assert.equal(props.scenes[0]!.media[0]!.source_duration_sec, 2);
});

test('props author_intro_memes: авторское видео + мем, текст хука вне центра', () => {
  const { manifest, media } = authorIntroManifest();
  const props = buildCompositionProps(manifest, media);
  assert.equal(props.composition_id, 'author_intro_memes');
  assert.equal(props.scenes[0]!.media[0]!.kind, 'author_video');
  assert.equal(props.scenes[0]!.media[0]!.media_type, 'video');
  assert.equal(props.scenes[0]!.media[0]!.source_duration_sec, 2);
  assert.equal(props.scenes[0]!.texts[0]!.role, 'hook');
  assert.equal(props.scenes[1]!.media[0]!.kind, 'meme');
  assert.equal(props.scenes[1]!.texts[0]!.role, 'main');
});

test('props: центральный текст на сцене с авторским видео запрещён', () => {
  const scenes = [
    makeScene({ ordinal: 1, texts: [textSlot('quote_text', 'main', 'Лицо перекрыто', { color: '#000000', opacity: 0.72 })], media: [mediaRef(AUTHOR_VIDEO_FILE)] }),
    makeScene({ ordinal: 2, texts: [textSlot('quote_text', 'main', 'Комментарий', { color: '#000000', opacity: 0.72 })], media: [mediaRef(MEME_FILE)] }),
    makeScene({ ordinal: 3, texts: [textSlot('cta', 'cta', 'Подпишись', null)] }),
  ];
  const manifest = makeManifest({ compositionType: 'author_intro_memes', scenes });
  expectCode(() => buildCompositionProps(manifest, [AUTHOR_VIDEO_FILE, MEME_FILE]), 'TEMPLATE_INVALID');
});

test('props: два слота в одной физической зоне сцены отклоняются', () => {
  const base = quoteCardManifest();
  const overlapping = {
    ...base.manifest,
    scenes: base.manifest.scenes.map((scene, index) =>
      index === 1
        ? { ...scene, text: [...scene.text, textSlot('extra_main', 'main', 'Второй текст', null)] }
        : scene,
    ),
  } as RenderManifestV2;
  expectCode(() => buildCompositionProps(overlapping, []), 'TEMPLATE_INVALID');
});

test('props: ошибки типа/сцен/медиа/checksum/аудио/переполнения — с кодом', () => {
  const base = quoteCardManifest();
  expectCode(
    () => buildCompositionProps({ ...base.manifest, composition_type: 'list_points' as never }, []),
    'COMPOSITION_UNSUPPORTED',
  );
  expectCode(
    () => buildCompositionProps({ ...base.manifest, scenes: base.manifest.scenes.slice(0, 2) }, []),
    'MANIFEST_INVALID',
  );
  expectCode(
    () =>
      buildCompositionProps(
        { ...base.manifest, template: { ...base.manifest.template, scene_count: 99 } },
        [],
      ),
    'MANIFEST_INVALID',
  );

  const photo = photoSlideshowManifest();
  expectCode(() => buildCompositionProps(photo.manifest, photo.media.slice(0, 2)), 'TEMPLATE_MEDIA_UNAVAILABLE');
  expectCode(
    () => buildCompositionProps(photo.manifest, photo.media.map((file, index) => (index === 0 ? { ...file, checksum: '0'.repeat(64) } : file))),
    'TEMPLATE_MEDIA_CHECKSUM_MISMATCH',
  );
  expectCode(
    () => buildCompositionProps(photo.manifest, photo.media.map((file, index) => (index === 0 ? { ...file, kind: 'meme' } : file))),
    'TEMPLATE_MEDIA_UNSUPPORTED',
  );

  const badAudio = {
    ...photo.manifest,
    scenes: photo.manifest.scenes.map((scene, index) =>
      index === 0
        ? { ...scene, media: scene.media.map((ref) => ({ ...ref, mute: false as unknown as true })) }
        : scene,
    ),
  } as RenderManifestV2;
  expectCode(() => buildCompositionProps(badAudio, photo.media), 'TEMPLATE_AUDIO_UNSUPPORTED');

  const overflow = {
    ...base.manifest,
    scenes: base.manifest.scenes.map((scene, index) =>
      index === 1
        ? { ...scene, text: scene.text.map((text) => ({ ...text, layout: { ...text.layout, fits: false } })) }
        : scene,
    ),
  } as RenderManifestV2;
  expectCode(() => buildCompositionProps(overflow, []), 'TEXT_OVERFLOW');

  const missingPlate = {
    ...photo.manifest,
    scenes: photo.manifest.scenes.map((scene, index) =>
      index === 0 ? { ...scene, text: scene.text.map((text) => ({ ...text, plate: null })) } : scene,
    ),
  } as RenderManifestV2;
  expectCode(() => buildCompositionProps(missingPlate, photo.media), 'MANIFEST_INVALID');

  const author = authorIntroManifest();
  expectCode(
    () => buildCompositionProps(author.manifest, author.media.map((file) => (file.kind === 'author_video' ? { ...file, duration_sec: null } : file))),
    'TEMPLATE_INVALID',
  );
});

test('props: текст без глифов и длинный непомещающийся текст не проходят', () => {
  const { manifest } = quoteCardManifest();
  const emoji = {
    ...manifest,
    scenes: manifest.scenes.map((scene, index) =>
      index === 0
        ? {
            ...scene,
            text: scene.text.map((text) => ({
              ...text,
              content: `${text.content} 😀`,
              layout: { ...text.layout, lines: [...text.layout.lines, '😀'] },
            })),
          }
        : scene,
    ),
  } as RenderManifestV2;
  expectCode(() => buildCompositionProps(emoji, []), 'TEMPLATE_INVALID');

  const manyLines = {
    ...manifest,
    scenes: manifest.scenes.map((scene, index) =>
      index === 1
        ? { ...scene, text: scene.text.map((text) => ({ ...text, layout: { ...text.layout, lines: ['1', '2', '3', '4', '5'] } })) }
        : scene,
    ),
  } as RenderManifestV2;
  expectCode(() => buildCompositionProps(manyLines, []), 'TEXT_OVERFLOW');

  // F-18 residual: design-code.v4 принимает max-тексты (hook 60/72, caption 80/42 и др.).
  const plate = { color: '#000000', opacity: 0.72 };
  const hook60 = 'Как реагировать на буллинг в школе и поддержать ребёнка дома';
  const main120 =
    'Просить о поддержке — не слабость: назови чувство словами, выбери человека, которому доверяешь, и попроси помощи сейчас.';
  const caption80 = 'Как реагировать на буллинг: спокойно поговорите с ребёнком и защитите его прямо!';
  const cta60 = 'Напишите мне, если хотите обсудить и помочь ребёнку в школе!';
  const v4 = {
    designCodeVersion: DESIGN_CODE_V4_VERSION,
    compositionType: 'photo_slideshow' as const,
  };
  const v4Manifest = makeManifest({
    compositionType: 'photo_slideshow',
    designCodeVersion: DESIGN_CODE_V4_VERSION,
    scenes: [
      makeScene({
        ordinal: 1,
        texts: [textSlot('hook_text', 'hook', hook60, plate, v4)],
        media: [mediaRef(PHOTO_FILES[0]!)],
      }),
      makeScene({
        ordinal: 2,
        texts: [
          textSlot('main_text', 'main', main120, plate, v4),
          textSlot('caption_text', 'caption', caption80, plate, v4),
        ],
        media: [mediaRef(PHOTO_FILES[1]!)],
      }),
      makeScene({
        ordinal: 3,
        texts: [textSlot('cta', 'cta', cta60, plate, v4)],
        media: [mediaRef(PHOTO_FILES[2]!)],
      }),
    ],
  });
  const v4Props = buildCompositionProps(v4Manifest, [...PHOTO_FILES]);
  assert.equal(v4Props.design_code_version, DESIGN_CODE_V4_VERSION);
  const v4Hook = v4Props.scenes[0]!.texts[0]!;
  assert.equal(v4Hook.zone.height, 340);
  assert.equal(v4Hook.max_lines, 4);
  assert.ok(v4Hook.lines.length <= 4 && v4Hook.font_size_px >= 72);
  const v4Main = v4Props.scenes[1]!.texts.find((text) => text.role === 'main')!;
  assert.equal(v4Main.zone.y, 630);
  assert.equal(v4Main.zone.height, 450);
  assert.ok(v4Main.lines.length <= 6 && v4Main.font_size_px >= 48);
  const v4Caption = v4Props.scenes[1]!.texts.find((text) => text.role === 'caption')!;
  assert.equal(v4Caption.zone.y, 1120);
  assert.equal(v4Caption.zone.height, 210);
  assert.equal(v4Caption.max_lines, 4);
  assert.ok(v4Caption.lines.length <= 4 && v4Caption.font_size_px >= 42);
  const v4Cta = v4Props.scenes[2]!.texts[0]!;
  assert.equal(v4Cta.max_lines, 3);
  assert.ok(v4Cta.lines.length <= 3 && v4Cta.font_size_px >= 48);
});
