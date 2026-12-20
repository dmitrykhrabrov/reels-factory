import {
  DESIGN_CODE_VERSION,
  RENDERER_BUNDLE_VERSION,
  RENDER_MANIFEST_V2_ALLOWED_OPERATIONS,
  getTextZoneSpec,
  layoutText,
  type CompositionSlotRole,
  type CompositionType,
  type DesignCodeVersion,
  type RenderManifestV2,
  type RenderManifestV2Media,
  type RenderManifestV2Scene,
  type RenderManifestV2Text,
  type TemplateMediaKind,
} from '@reels/contracts';
import type { RenderMediaFileInput } from '../../src/types';

/** Фикстуры unit/render-smoke: валидные манифесты v2 и локальные медиа-файлы. */

export const UUID = {
  photo1: '00000000-0000-4000-8000-000000000301',
  photo2: '00000000-0000-4000-8000-000000000302',
  photo3: '00000000-0000-4000-8000-000000000303',
  meme: '00000000-0000-4000-8000-000000000304',
  authorVideo: '00000000-0000-4000-8000-000000000305',
} as const;

export function sha(seed: string): string {
  return seed.repeat(64).slice(0, 64);
}

export interface TestMedia extends RenderMediaFileInput {
  kind: TemplateMediaKind;
}

export const PHOTO_FILES: TestMedia[] = [
  { asset_id: UUID.photo1, kind: 'photo', checksum: sha('a'), file_path: 'virtual/photo-1.png', duration_sec: null },
  { asset_id: UUID.photo2, kind: 'photo', checksum: sha('b'), file_path: 'virtual/photo-2.png', duration_sec: null },
  { asset_id: UUID.photo3, kind: 'photo', checksum: sha('c'), file_path: 'virtual/photo-3.png', duration_sec: null },
];

export const MEME_FILE: TestMedia = {
  asset_id: UUID.meme,
  kind: 'meme',
  checksum: sha('d'),
  file_path: 'virtual/meme.png',
  duration_sec: null,
};

export const AUTHOR_VIDEO_FILE: TestMedia = {
  asset_id: UUID.authorVideo,
  kind: 'author_video',
  checksum: sha('e'),
  file_path: 'virtual/author-video.mp4',
  duration_sec: 2,
};

export function textSlot(
  slotId: string,
  role: CompositionSlotRole,
  content: string,
  plate: { color: string; opacity: number } | null,
  options?: {
    fontFamily?: string;
    color?: string;
    designCodeVersion?: DesignCodeVersion;
    compositionType?: CompositionType;
  },
): RenderManifestV2Text {
  const fontFamily = options?.fontFamily ?? 'DejaVu Sans';
  const color = options?.color ?? '#ffffff';
  const designCodeVersion = options?.designCodeVersion ?? DESIGN_CODE_VERSION;
  const zone = getTextZoneSpec(role, designCodeVersion, options?.compositionType);
  if (!zone) throw new Error(`fixture role ${role} unsupported in ${designCodeVersion}`);
  const layout = layoutText({
    text: content,
    role,
    fontFamily,
    plate: plate !== null,
    designCodeVersion,
    ...(options?.compositionType ? { compositionType: options.compositionType } : {}),
  });
  if (!layout.fits) throw new Error(`fixture text does not fit: ${slotId}`);
  return {
    slot_id: slotId,
    role,
    content,
    max_lines: zone.maxLines,
    layout: {
      font_family: layout.fontFamily,
      font_weight: layout.fontWeight,
      font_size_px: layout.fontSizePx,
      line_height: layout.lineHeight,
      lines: layout.lines,
      block_height_px: layout.blockHeightPx,
      fits: layout.fits,
      ...(layout.list
        ? {
            list: {
              items: layout.list.items.map((item) => ({ marker: item.marker, lines: [...item.lines] })),
              hanging_indent_px: layout.list.hangingIndentPx,
            },
          }
        : {}),
    },
    color,
    plate,
  };
}

export function mediaRef(file: TestMedia, order = 1): RenderManifestV2Media {
  return {
    asset_id: file.asset_id,
    kind: file.kind,
    checksum: file.checksum,
    order,
    mute: true,
    fit: 'cover',
    position: 'center',
  };
}

export function makeScene(input: {
  ordinal: number;
  durationSec?: number;
  texts: RenderManifestV2Text[];
  media?: RenderManifestV2Media[];
  background?: { type: 'color'; color: string } | { type: 'media' };
  transition?: RenderManifestV2Scene['transition'];
  transitionDurationSec?: number;
  kenBurns?: RenderManifestV2Scene['ken_burns'];
}): RenderManifestV2Scene {
  const media = input.media ?? [];
  return {
    ordinal: input.ordinal,
    start_sec: 0,
    duration_sec: input.durationSec ?? 1,
    transition: input.transition ?? 'fade',
    transition_duration_sec: input.transitionDurationSec ?? 0.3,
    background: input.background ?? (media.length > 0 ? { type: 'media' } : { type: 'color', color: '#111111' }),
    media,
    text: input.texts,
    ...(input.kenBurns ? { ken_burns: input.kenBurns } : {}),
  };
}

export function makeManifest(input: {
  compositionType: CompositionType;
  scenes: RenderManifestV2Scene[];
  fonts?: string[];
  colorPalette?: string[];
  designCodeVersion?: DesignCodeVersion;
}): RenderManifestV2 {
  const scenes = input.scenes.map((scene, index) => {
    const previous = input.scenes.slice(0, index).reduce((sum, item) => sum + item.duration_sec, 0);
    return { ...scene, start_sec: Math.round(previous * 1000) / 1000 };
  });
  const duration = scenes.reduce((sum, scene) => sum + scene.duration_sec, 0);
  return {
    schema_version: 'render-manifest.v2',
    draft_version_id: '00000000-0000-4000-8000-000000000401',
    job_id: '00000000-0000-4000-8000-000000000402',
    engine: 'remotion',
    composition_type: input.compositionType,
    template: {
      id: '00000000-0000-4000-8000-000000000403',
      version: 'v1',
      title: `Фикстура ${input.compositionType}`,
      scene_count: scenes.length,
      duration_sec: duration,
    },
    bundle_version: RENDERER_BUNDLE_VERSION,
    design_code_version: input.designCodeVersion ?? DESIGN_CODE_VERSION,
    output: { aspect_ratio: '9:16', width: 1080, height: 1920, fps: 30, max_duration_sec: 30, video_codec: 'h264' },
    safe_zones: { top_px: 250, bottom_px: 350, side_px: 60 },
    timing_source: 'template',
    fonts: input.fonts ?? ['DejaVu Sans'],
    color_palette: input.colorPalette ?? ['#111111', '#ffffff', '#ffb703'],
    scenes,
    music: null,
    variants: { without_music: true, with_music: false },
    allowed_operations: [...RENDER_MANIFEST_V2_ALLOWED_OPERATIONS],
    checksum: 'f'.repeat(64),
  };
}

const PLATE = { color: '#000000', opacity: 0.72 };

export function quoteCardManifest(): { manifest: RenderManifestV2; media: TestMedia[] } {
  const scenes = [
    makeScene({ ordinal: 1, texts: [textSlot('hook_text', 'hook', 'Короткий хук', null)] }),
    makeScene({ ordinal: 2, texts: [textSlot('quote_text', 'quote', 'Цитата для проверки переноса', null)] }),
    makeScene({ ordinal: 3, texts: [textSlot('source_note', 'source', 'Источник', null)] }),
    makeScene({ ordinal: 4, texts: [textSlot('cta', 'cta', 'Напиши мне', null)] }),
  ];
  return { manifest: makeManifest({ compositionType: 'quote_card', scenes }), media: [] };
}

export function photoSlideshowManifest(): { manifest: RenderManifestV2; media: TestMedia[] } {
  const scenes = [
    makeScene({ ordinal: 1, texts: [textSlot('hook_text', 'hook', 'Три фото и хук', PLATE)], media: [mediaRef(PHOTO_FILES[0]!)] }),
    makeScene({ ordinal: 2, texts: [textSlot('quote_text', 'main', 'Текст слайда', PLATE)], media: [mediaRef(PHOTO_FILES[1]!)] }),
    makeScene({ ordinal: 3, texts: [textSlot('source_note', 'caption', 'Подпись к фото', PLATE)], media: [mediaRef(PHOTO_FILES[2]!)] }),
    makeScene({ ordinal: 4, texts: [textSlot('cta', 'cta', 'Листай дальше', null)] }),
  ];
  return { manifest: makeManifest({ compositionType: 'photo_slideshow', scenes }), media: [...PHOTO_FILES] };
}

export function memeCaptionManifest(): { manifest: RenderManifestV2; media: TestMedia[] } {
  const scenes = [
    makeScene({ ordinal: 1, texts: [textSlot('hook_text', 'hook', 'Верхняя подпись', PLATE)], media: [mediaRef(MEME_FILE)] }),
    makeScene({ ordinal: 2, texts: [textSlot('quote_text', 'main', 'Подпись мема', PLATE)], media: [mediaRef(MEME_FILE)] }),
    makeScene({ ordinal: 3, texts: [textSlot('cta', 'cta', 'Напиши', null)] }),
  ];
  return { manifest: makeManifest({ compositionType: 'meme_caption', scenes }), media: [MEME_FILE] };
}

export function authorIntroManifest(): { manifest: RenderManifestV2; media: TestMedia[] } {
  const scenes = [
    makeScene({ ordinal: 1, texts: [textSlot('hook_text', 'hook', 'Вводный текст', PLATE)], media: [mediaRef(AUTHOR_VIDEO_FILE)] }),
    makeScene({ ordinal: 2, texts: [textSlot('quote_text', 'main', 'Комментарий к мему', PLATE)], media: [mediaRef(MEME_FILE)] }),
    makeScene({ ordinal: 3, texts: [textSlot('cta', 'cta', 'Подпишись', null)] }),
  ];
  return {
    manifest: makeManifest({ compositionType: 'author_intro_memes', scenes }),
    media: [AUTHOR_VIDEO_FILE, MEME_FILE],
  };
}
