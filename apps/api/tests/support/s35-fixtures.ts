import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type {
  CompositionScene,
  CompositionSlotRole,
  TemplateSlot,
  TemplateSpec,
} from '@reels/contracts';

/** S3.5-фикстуры: конфиг 4 типов и payload-ы для API/unit-тестов. */

/** Временный каталог тестовых медиа (очищается тестом). */
export function makeTempMediaDir(prefix = 'reels-s35-'): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

/** Синтетическое изображение через локальный ffmpeg (только для тестов/CI). */
export function generateImage(filePath: string, width: number, height: number, color = 'blue'): boolean {
  const ffmpeg = process.env.FFMPEG_PATH || 'ffmpeg';
  const result = spawnSync(
    ffmpeg,
    ['-y', '-f', 'lavfi', '-i', `color=c=${color}:s=${width}x${height}`, '-frames:v', '1', filePath],
    { stdio: 'ignore', windowsHide: true },
  );
  return !result.error && result.status === 0 && fs.existsSync(filePath);
}

/** Синтетическое видео через локальный ffmpeg (без звука, H.264). */
export function generateVideo(
  filePath: string,
  width: number,
  height: number,
  durationSec: number,
  color = 'red',
): boolean {
  const ffmpeg = process.env.FFMPEG_PATH || 'ffmpeg';
  const result = spawnSync(
    ffmpeg,
    [
      '-y',
      '-f',
      'lavfi',
      '-i',
      `color=c=${color}:s=${width}x${height}:d=${durationSec}`,
      '-c:v',
      'libx264',
      '-preset',
      'ultrafast',
      '-pix_fmt',
      'yuv420p',
      '-r',
      '30',
      '-an',
      filePath,
    ],
    { stdio: 'ignore', windowsHide: true },
  );
  return !result.error && result.status === 0 && fs.existsSync(filePath);
}

/** FormData для POST /v1/template-media (multipart). */
export function templateMediaForm(input: {
  buffer: Buffer;
  filename: string;
  mime: string;
  kind: string;
  rights?: string;
  rightsBasis?: string;
  rightsConfirmed?: boolean;
  description?: string;
  mood?: string;
  source?: string;
  attribution?: string;
  screened?: boolean;
}): FormData {
  const form = new FormData();
  form.append('file', new Blob([new Uint8Array(input.buffer)], { type: input.mime }), input.filename);
  form.append('kind', input.kind);
  form.append('rights', input.rights ?? 'own');
  form.append('rights_basis', input.rightsBasis ?? 'Собственный синтетический ассет для теста');
  form.append('rights_confirmed', input.rightsConfirmed === false ? 'false' : 'true');
  if (input.description !== undefined) form.append('description', input.description);
  if (input.mood !== undefined) form.append('mood', input.mood);
  if (input.source !== undefined) form.append('source', input.source);
  if (input.attribution !== undefined) form.append('attribution', input.attribution);
  if (input.screened !== undefined) form.append('screened', input.screened ? 'true' : 'false');
  return form;
}

export interface MediaAssetRef {
  id: string;
  checksum: string;
}

export interface SceneTextInput {
  slot_id: string;
  role: CompositionSlotRole;
  max_lines?: number;
}

export function textSlot(id: string, required: boolean, maxChars = 500, description = 'Слот'): TemplateSlot {
  return { id, kind: 'text', required, maxChars, description };
}

export function mediaRef(asset: MediaAssetRef, order = 1) {
  return {
    asset_id: asset.id,
    checksum: asset.checksum,
    order,
    mute: true as const,
    fit: 'cover' as const,
    position: 'center' as const,
  };
}

export function makeScene(
  ordinal: number,
  durationSec: number,
  text: SceneTextInput[],
  media: ReturnType<typeof mediaRef>[] = [],
  background: { type: 'color'; color: string } | { type: 'media' } =
    media.length > 0 ? { type: 'media' } : { type: 'color', color: '#111111' },
): CompositionScene {
  return {
    ordinal,
    duration_sec: durationSec,
    transition: 'fade',
    transition_duration_sec: 0.3,
    background,
    media,
    text,
  };
}

const DEFAULT_PALETTE = ['#111111', '#ffffff', '#ffb703'];
const DEFAULT_FONTS = ['DejaVu Sans'];

const QUOTE_SLOTS = [
  // F-05/B2: seed v5-бюджеты — реалистичные 30/81/59/42; pixelCap справочный.
  textSlot('hook_text', true, 30, 'Хук'),
  textSlot('quote_text', true, 81, 'Цитата'),
  textSlot('source_note', false, 59, 'Источник'),
  textSlot('cta', true, 42, 'CTA'),
];

export function quoteCardScenes(): CompositionScene[] {
  return [
    makeScene(1, 1, [{ slot_id: 'hook_text', role: 'hook' }]),
    makeScene(2, 1, [{ slot_id: 'quote_text', role: 'quote' }]),
    makeScene(3, 1, [{ slot_id: 'source_note', role: 'source' }]),
    makeScene(4, 1, [{ slot_id: 'cta', role: 'cta' }]),
  ];
}

export function quoteCardSpec(overrides: Partial<TemplateSpec> = {}): TemplateSpec {
  return {
    id: '00000000-0000-4000-8000-000000000101',
    version: 'v5',
    title: 'Фикстура quote_card',
    description: 'Фикстура Sprint 3.5',
    category: 'quote',
    language: 'ru',
    durationSec: 4,
    sceneCount: 4,
    aspectRatio: '9:16',
    resolution: '1080x1920',
    fps: 30,
    tags: [],
    slots: QUOTE_SLOTS,
    visualStyle: 'quote_card',
    textStyle: 'bold',
    colorPalette: DEFAULT_PALETTE,
    fonts: DEFAULT_FONTS,
    rights: 'own',
    source: 'test',
    examples: [],
    status: 'active',
    composition_type: 'quote_card',
    design_code_version: 'design-code.v1',
    composition: { timing_source: 'template', scenes: quoteCardScenes() },
    ...overrides,
  };
}

export function quoteCardPayload(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    title: 'Фикстура quote_card S3.5',
    description: 'Фикстура Sprint 3.5',
    category: 'quote',
    durationSec: 4,
    sceneCount: 4,
    slots: QUOTE_SLOTS,
    visualStyle: 'quote_card',
    textStyle: 'bold',
    colorPalette: DEFAULT_PALETTE,
    fonts: DEFAULT_FONTS,
    rights: 'own',
    source: 'test-owner',
    composition_type: 'quote_card',
    design_code_version: 'design-code.v1',
    composition: { timing_source: 'template', scenes: quoteCardScenes() },
    ...overrides,
  };
}

// F-09/F-12: design-code.v2 / quote_card v6 — 4 сцены (hook → quote|list →
// source+caption B → CTA), статические бюджеты 30/120/80/80/60.
export const QUOTE_V2_SLOTS: TemplateSlot[] = [
  textSlot('hook_text', true, 30, 'Хук'),
  textSlot('quote_text', true, 120, 'Цитата'),
  textSlot('source_note', false, 80, 'Источник'),
  textSlot('caption_text', false, 80, 'Подпись (зона caption, сцена 3 с source)'),
  textSlot('cta', true, 60, 'CTA'),
];

export function quoteCardV2Scenes(): CompositionScene[] {
  return [
    makeScene(1, 1, [{ slot_id: 'hook_text', role: 'hook' }]),
    makeScene(2, 1, [{ slot_id: 'quote_text', role: 'quote' }]),
    makeScene(3, 1, [
      { slot_id: 'source_note', role: 'source' },
      { slot_id: 'caption_text', role: 'caption' },
    ]),
    makeScene(4, 1, [{ slot_id: 'cta', role: 'cta' }]),
  ];
}

export function quoteCardV2Spec(overrides: Partial<TemplateSpec> = {}): TemplateSpec {
  return {
    ...quoteCardSpec(),
    version: 'v6',
    slots: QUOTE_V2_SLOTS,
    design_code_version: 'design-code.v2',
    composition: { timing_source: 'template', scenes: quoteCardV2Scenes() },
    ...overrides,
  };
}

export function quoteCardV2ListSpec(overrides: Partial<TemplateSpec> = {}): TemplateSpec {
  return quoteCardV2Spec({
    slots: [
      ...QUOTE_V2_SLOTS.filter((slot) => slot.id !== 'quote_text'),
      textSlot('list_text', true, 120, 'Список 1.–5.'),
    ],
    composition: {
      timing_source: 'template',
      scenes: [
        makeScene(1, 1, [{ slot_id: 'hook_text', role: 'hook' }]),
        makeScene(2, 1, [{ slot_id: 'list_text', role: 'list' }]),
        makeScene(3, 1, [
          { slot_id: 'source_note', role: 'source' },
          { slot_id: 'caption_text', role: 'caption' },
        ]),
        makeScene(4, 1, [{ slot_id: 'cta', role: 'cta' }]),
      ],
    },
    ...overrides,
  });
}

const SLIDESHOW_SLOTS = [
  // F-05/B2: реалистичные бюджеты; pixelCap (в т.ч. для media-фона) справочный.
  textSlot('hook_text', true, 30, 'Хук'),
  textSlot('quote_text', true, 81, 'Текст слайда'),
  textSlot('source_note', false, 59, 'Подпись'),
  textSlot('cta', true, 42, 'CTA'),
];

export function photoSlideshowScenes(media: MediaAssetRef[]): CompositionScene[] {
  return [
    makeScene(1, 1, [{ slot_id: 'hook_text', role: 'hook' }], [mediaRef(media[0]!, 1)]),
    makeScene(2, 1, [{ slot_id: 'quote_text', role: 'main' }], [mediaRef(media[1]!, 1)]),
    makeScene(3, 1, [{ slot_id: 'source_note', role: 'caption' }], [mediaRef(media[2]!, 1)]),
    makeScene(4, 1, [{ slot_id: 'cta', role: 'cta' }]),
  ];
}

export function photoSlideshowSpec(media: MediaAssetRef[], overrides: Partial<TemplateSpec> = {}): TemplateSpec {
  return {
    id: '00000000-0000-4000-8000-000000000102',
    version: 'v1',
    title: 'Фикстура photo_slideshow',
    description: 'Фикстура Sprint 3.5',
    category: 'photo_slideshow',
    language: 'ru',
    durationSec: 4,
    sceneCount: 4,
    aspectRatio: '9:16',
    resolution: '1080x1920',
    fps: 30,
    tags: [],
    slots: SLIDESHOW_SLOTS,
    visualStyle: 'photo_slideshow',
    textStyle: 'bold',
    colorPalette: DEFAULT_PALETTE,
    fonts: DEFAULT_FONTS,
    rights: 'own',
    source: 'test',
    examples: [],
    status: 'active',
    composition_type: 'photo_slideshow',
    design_code_version: 'design-code.v1',
    composition: { timing_source: 'template', scenes: photoSlideshowScenes(media) },
    ...overrides,
  };
}

export function photoSlideshowPayload(media: MediaAssetRef[], overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    title: 'Фикстура photo_slideshow S3.5',
    description: 'Фикстура Sprint 3.5',
    category: 'photo_slideshow',
    durationSec: 4,
    sceneCount: 4,
    slots: SLIDESHOW_SLOTS,
    visualStyle: 'photo_slideshow',
    textStyle: 'bold',
    colorPalette: DEFAULT_PALETTE,
    fonts: DEFAULT_FONTS,
    rights: 'own',
    source: 'test-owner',
    composition_type: 'photo_slideshow',
    design_code_version: 'design-code.v1',
    composition: { timing_source: 'template', scenes: photoSlideshowScenes(media) },
    ...overrides,
  };
}

const MEME_SLOTS = [
  // F-05/B2: реалистичные бюджеты; pixelCap (в т.ч. для media-фона) справочный.
  textSlot('hook_text', true, 30, 'Верхняя подпись'),
  textSlot('quote_text', true, 81, 'Подпись мема'),
  textSlot('cta', true, 42, 'CTA'),
];

export function memeCaptionScenes(meme: MediaAssetRef): CompositionScene[] {
  return [
    makeScene(1, 1, [{ slot_id: 'hook_text', role: 'hook' }], [mediaRef(meme, 1)]),
    makeScene(2, 1, [{ slot_id: 'quote_text', role: 'main' }], [mediaRef(meme, 1)]),
    makeScene(3, 1, [{ slot_id: 'cta', role: 'cta' }]),
  ];
}

export function memeCaptionPayload(meme: MediaAssetRef, overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    title: 'Фикстура meme_caption S3.5',
    description: 'Фикстура Sprint 3.5',
    category: 'meme',
    durationSec: 3,
    sceneCount: 3,
    slots: MEME_SLOTS,
    visualStyle: 'meme_caption',
    textStyle: 'bold',
    colorPalette: DEFAULT_PALETTE,
    fonts: DEFAULT_FONTS,
    rights: 'own',
    source: 'test-owner',
    composition_type: 'meme_caption',
    design_code_version: 'design-code.v1',
    composition: { timing_source: 'template', scenes: memeCaptionScenes(meme) },
    ...overrides,
  };
}

const AUTHOR_SLOTS = [
  // F-05/B2: реалистичные бюджеты; pixelCap (в т.ч. для media-фона) справочный.
  textSlot('hook_text', true, 30, 'Вводный текст'),
  textSlot('quote_text', true, 81, 'Комментарий'),
  textSlot('cta', true, 42, 'CTA'),
];

export function authorIntroScenes(authorVideo: MediaAssetRef, meme: MediaAssetRef): CompositionScene[] {
  return [
    makeScene(1, 1, [{ slot_id: 'hook_text', role: 'hook' }], [mediaRef(authorVideo, 1)]),
    {
      ...makeScene(2, 1, [{ slot_id: 'quote_text', role: 'main' }], [mediaRef(meme, 1)]),
      // F-11/v1.5: переход author_video → meme только cut.
      transition: 'cut',
      transition_duration_sec: 0,
    },
    makeScene(3, 1, [{ slot_id: 'cta', role: 'cta' }]),
  ];
}

export function authorIntroPayload(
  authorVideo: MediaAssetRef,
  meme: MediaAssetRef,
  overrides: Record<string, unknown> = {},
): Record<string, unknown> {
  return {
    title: 'Фикстура author_intro_memes S3.5',
    description: 'Фикстура Sprint 3.5',
    category: 'author_face',
    durationSec: 3,
    sceneCount: 3,
    slots: AUTHOR_SLOTS,
    visualStyle: 'author_intro_memes',
    textStyle: 'bold',
    colorPalette: DEFAULT_PALETTE,
    fonts: DEFAULT_FONTS,
    rights: 'own',
    source: 'test-owner',
    composition_type: 'author_intro_memes',
    design_code_version: 'design-code.v1',
    composition: { timing_source: 'template', scenes: authorIntroScenes(authorVideo, meme) },
    ...overrides,
  };
}
