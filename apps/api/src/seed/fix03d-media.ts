import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type {
  CompositionMediaRef,
  CompositionScene,
  CompositionType,
  DesignCodeVersion,
  TemplateComposition,
  TemplateSpec,
  TemplateSlot,
} from '@reels/contracts';
import { templateMedia, templateMediaAudit, type TemplateMediaInsert } from '../database/schema';
import type { Tx } from '../database/database.service';
import type { ObjectStorage } from '../storage/object-storage.port';
import { SEED_PROFILE_ID, SEED_TEMPLATE_IDS, SEED_TEMPLATE_MAX_CHARS_V3 } from './seed-data';

/**
 * fix-03d (F-10/F-11/F-01 C): курируемая выборка медиа.
 * Манифест и бинарники лежат в apps/api/seed-media/fix03d; массовый импорт
 * датасетов/Telegram-экспорта не выполняется. seed идемпотентен: строки медиа
 * имеют стабильные id, бинарники загружаются в приватный S3 при наличии storage
 * (production/CI db:seed), в тестовом harness без storage строки создаются без
 * загрузки (файлы нужны только для checksum/размеров).
 */
export interface Fix03dManifestItem {
  id: string;
  file: string;
  kind: 'photo' | 'meme' | 'author_video';
  mime: string;
  mood: string[];
  description: string;
  source: string;
  attribution: string;
  rights: string;
  rights_basis: string;
  rights_confirmed: boolean;
  owner_risk: boolean;
  owner_risk_basis: string;
  language: string;
  cultural_ref: string;
  toxicity: string;
  screened: boolean;
  screening_notes: string;
  width: number | null;
  height: number | null;
  duration_sec: number | null;
  source_description?: string;
  ocr?: string;
  telegram_message_id?: string;
  telegram_date?: string;
  original_file?: string;
  processing?: string;
}

export interface Fix03dManifest {
  version: number;
  generated_at: string;
  producer: string;
  sources: Record<string, string>;
  assignments: {
    photo_slideshow: string[];
    meme_caption: string[];
    author_intro_memes: { author_video: string; meme: string };
  };
  moods: string[];
  items: Fix03dManifestItem[];
}

export interface PreparedFix03dMedia {
  item: Fix03dManifestItem;
  buffer: Buffer;
  checksum: string;
  size: number;
}

export interface Fix03dSeedMedia {
  manifest: Fix03dManifest;
  entries: PreparedFix03dMedia[];
}

function resolveSeedMediaDir(): string {
  const candidates = [
    path.resolve(process.cwd(), 'seed-media/fix03d'),
    path.resolve(__dirname, '../../../seed-media/fix03d'),
    path.resolve(__dirname, '../../seed-media/fix03d'),
    path.resolve(__dirname, '../../../../apps/api/seed-media/fix03d'),
  ];
  for (const candidate of candidates) {
    if (fs.existsSync(path.join(candidate, 'manifest.json'))) return candidate;
  }
  throw new Error(
    `fix-03d: не найден seed-media/fix03d/manifest.json (искали: ${candidates.join(', ')})`,
  );
}

export function loadFix03dSeedMedia(): Fix03dSeedMedia {
  const dir = resolveSeedMediaDir();
  const manifest = JSON.parse(fs.readFileSync(path.join(dir, 'manifest.json'), 'utf8')) as Fix03dManifest;
  if (!Array.isArray(manifest.items) || manifest.items.length === 0) {
    throw new Error('fix-03d: пустой manifest seed-медиа');
  }
  for (const item of manifest.items) {
    if (item.owner_risk && item.rights_confirmed) {
      throw new Error(
        `fix-03d: ${item.id}: owner_risk=true нельзя ставить одновременно с rights_confirmed=true`,
      );
    }
  }
  const entries: PreparedFix03dMedia[] = manifest.items.map((item) => {
    const filePath = path.join(dir, item.file);
    if (!fs.existsSync(filePath)) {
      throw new Error(`fix-03d: отсутствует seed-медиа ${item.file}`);
    }
    const buffer = fs.readFileSync(filePath);
    return {
      item,
      buffer,
      checksum: createHash('sha256').update(buffer).digest('hex'),
      size: buffer.length,
    };
  });
  return { manifest, entries };
}

function extensionForMime(mime: string): string {
  if (mime === 'image/png') return '.png';
  if (mime === 'image/webp') return '.webp';
  if (mime === 'video/webm') return '.webm';
  if (mime === 'video/mp4') return '.mp4';
  return '.jpg';
}

function deterministicAuditId(mediaId: string): string {
  const hex = createHash('sha256').update(`${mediaId}:owner_risk:seed`).digest('hex');
  return [
    hex.slice(0, 8),
    hex.slice(8, 12),
    `4${hex.slice(13, 16)}`,
    `8${hex.slice(17, 20)}`,
    hex.slice(20, 32),
  ].join('-');
}

/** Вставка курируемых медиа + загрузка бинарников (если storage передан). */
export async function seedFix03dMedia(
  tx: Tx,
  options: {
    ownerId: string;
    storage?: ObjectStorage;
    mediaPrefix?: string;
    profileId?: string;
    now?: Date;
  },
): Promise<{ media: number; uploaded: number }> {
  const profileId = options.profileId ?? SEED_PROFILE_ID;
  const now = options.now ?? new Date('2026-12-20T00:00:00.000Z');
  const prefix = (options.mediaPrefix ?? 'media/').replace(/\/+$/, '');
  const { entries } = loadFix03dSeedMedia();
  let uploaded = 0;
  for (const entry of entries) {
    const item = entry.item;
    const storageKey = `${prefix ? `${prefix}/` : ''}templates/${profileId}/${item.id}/source${extensionForMime(item.mime)}`;
    if (options.storage) {
      await options.storage.putObject({ key: storageKey, body: entry.buffer, contentType: item.mime });
      uploaded += 1;
    }
    const values: TemplateMediaInsert = {
      id: item.id,
      profileId,
      kind: item.kind,
      storageKey,
      mime: item.mime,
      size: entry.size,
      checksum: entry.checksum,
      width: item.width,
      height: item.height,
      durationSec: item.duration_sec,
      rights: item.rights,
      rightsBasis: item.rights_basis,
      rightsConfirmed: item.rights_confirmed,
      ownerRisk: item.owner_risk,
      ownerRiskBasis: item.owner_risk_basis,
      ownerRiskBy: item.owner_risk ? options.ownerId : null,
      ownerRiskAt: item.owner_risk ? now : null,
      description: item.description,
      source: item.source,
      attribution: item.attribution,
      mood: item.mood,
      language: item.language,
      culturalRef: item.cultural_ref,
      toxicity: item.toxicity,
      screened: item.screened,
      screeningNotes: item.screening_notes,
      status: 'active',
      createdBy: options.ownerId,
      createdAt: now,
      updatedAt: now,
    };
    await tx.insert(templateMedia).values(values).onConflictDoNothing();
    if (item.owner_risk) {
      await tx
        .insert(templateMediaAudit)
        .values({
          id: deterministicAuditId(item.id),
          profileId,
          mediaId: item.id,
          action: 'owner_risk_set',
          actorId: options.ownerId,
          payload: { fields: ['owner_risk'], owner_risk: true, rights_confirmed: false, seed: 'fix-03d' },
          createdAt: now,
        })
        .onConflictDoNothing();
    }
  }
  return { media: entries.length, uploaded };
}

export interface Fix03dTemplateDefinition {
  id: string;
  title: string;
  description: string;
  category: 'photo_slideshow' | 'meme' | 'author_face';
  style: string;
  durationSec: number;
  sceneCount: number;
  slots: TemplateSlot[];
  compositionType: CompositionType;
  designCodeVersion: DesignCodeVersion;
}

function textSlot(id: string, required: boolean, maxChars: number, description: string): TemplateSlot {
  return { id, kind: 'text', required, maxChars, description };
}

export const FIX03D_TEMPLATE_DEFINITIONS: readonly Fix03dTemplateDefinition[] = [
  {
    id: SEED_TEMPLATE_IDS.photo_slideshow,
    title: 'Фото-подборка: 4 кадра',
    description:
      'Слайдшоу из четырёх фиксированных фото (F-10 COCO): хук, основная мысль, подпись и CTA. Медиа без звука, тайминги из шаблона.',
    category: 'photo_slideshow',
    style: 'photo_slideshow',
    durationSec: 20,
    sceneCount: 4,
    slots: [
      textSlot('hook_text', true, 30, 'Хук в первые секунды: одна короткая мысль.'),
      textSlot('main_text', true, 120, 'Основная мысль/подпись к подборке.'),
      textSlot('caption_text', false, 80, 'Дополнительная подпись к кадру.'),
      textSlot('cta', true, 60, 'Финальный призыв.'),
    ],
    compositionType: 'photo_slideshow',
    designCodeVersion: 'design-code.v1',
  },
  {
    id: SEED_TEMPLATE_IDS.meme_caption,
    title: 'Мемы + текст',
    description:
      'Два фиксированных мема (F-10 Russian Meme Dataset) с хуком, основной мыслью, подписью и CTA. Медиа без звука.',
    category: 'meme',
    style: 'meme',
    durationSec: 15,
    sceneCount: 3,
    slots: [
      textSlot('hook_text', true, 30, 'Хук в первые секунды: одна короткая мысль.'),
      textSlot('main_text', true, 120, 'Основная мысль/комментарий к мемам.'),
      textSlot('caption_text', false, 80, 'Подпись к мему.'),
      textSlot('cta', true, 60, 'Финальный призыв.'),
    ],
    compositionType: 'meme_caption',
    designCodeVersion: 'design-code.v1',
  },
  {
    id: SEED_TEMPLATE_IDS.author_intro_memes,
    title: 'Подводка → мемы',
    description:
      'Ровно один author_video + ровно один meme из двух разных клипов Telegram (F-11), переход только cut; хук, основная мысль, источник, подпись и CTA. Медиа без звука.',
    category: 'author_face',
    style: 'author_face',
    durationSec: 15,
    sceneCount: 3,
    slots: [
      textSlot('hook_text', true, 30, 'Хук в первые секунды: одна короткая мысль.'),
      textSlot('main_text', true, 120, 'Основная мысль/комментарий к мему.'),
      textSlot('source_note', false, 80, 'Источник/автор клипа (не выдумывать).'),
      textSlot('caption_text', false, 80, 'Дополнительная подпись.'),
      textSlot('cta', true, 60, 'Финальный призыв.'),
    ],
    compositionType: 'author_intro_memes',
    designCodeVersion: 'design-code.v1',
  },
];

/**
 * F-18/B2+H2: v2-версии 3 новых типов — design-code.v3, бюджеты
 * hook 60 / main 120 / caption|source 80 / CTA 60; композиции/медиа те же.
 * v1 остаётся историей и не переписывается.
 */
export const FIX03D_TEMPLATE_DEFINITIONS_V2: readonly Fix03dTemplateDefinition[] =
  FIX03D_TEMPLATE_DEFINITIONS.map((definition) => ({
    ...definition,
    designCodeVersion: 'design-code.v3',
    slots: definition.slots.map((slot) => {
      const budget =
        SEED_TEMPLATE_MAX_CHARS_V3[slot.id as keyof typeof SEED_TEMPLATE_MAX_CHARS_V3];
      return budget === undefined ? slot : { ...slot, maxChars: budget };
    }),
  }));

/**
 * F-18 residual (job 802bd7d1): v3-версии 3 новых типов — design-code.v4,
 * те же бюджеты hook 60 / main 120 / caption|source 80 / CTA 60; зоны v4
 * вмещают maxChars на нижних пределах. v2/v1 остаются историей.
 */
export const FIX03D_TEMPLATE_DEFINITIONS_V3: readonly Fix03dTemplateDefinition[] =
  FIX03D_TEMPLATE_DEFINITIONS_V2.map((definition) => ({
    ...definition,
    designCodeVersion: 'design-code.v4',
  }));

function byId(entries: PreparedFix03dMedia[], id: string): PreparedFix03dMedia {
  const found = entries.find((entry) => entry.item.id === id);
  if (!found) throw new Error(`fix-03d: в manifest нет медиа ${id}`);
  return found;
}

function mediaRef(entry: PreparedFix03dMedia, order: number): CompositionMediaRef {
  return {
    asset_id: entry.item.id,
    checksum: entry.checksum,
    order,
    mute: true,
    fit: 'cover',
    position: 'center',
  };
}

function mediaScene(
  ordinal: number,
  entry: PreparedFix03dMedia,
  text: CompositionScene['text'],
  transition: CompositionScene['transition'] = 'fade',
): CompositionScene {
  return {
    ordinal,
    duration_sec: 5,
    transition,
    transition_duration_sec: transition === 'cut' ? 0 : 0.3,
    background: { type: 'media' },
    media: [mediaRef(entry, 1)],
    text,
  };
}

function buildComposition(
  entry: Fix03dTemplateDefinition,
  entries: PreparedFix03dMedia[],
  assignments: Fix03dManifest['assignments'],
): TemplateComposition {
  if (entry.compositionType === 'photo_slideshow') {
    const photos = assignments.photo_slideshow.map((id) => byId(entries, id));
    if (photos.length !== 4) throw new Error('fix-03d: photo_slideshow требует 4 фото в assignments');
    const roles: Array<{ slot_id: string; role: CompositionScene['text'][number]['role'] }> = [
      { slot_id: 'hook_text', role: 'hook' },
      { slot_id: 'main_text', role: 'main' },
      { slot_id: 'caption_text', role: 'caption' },
      { slot_id: 'cta', role: 'cta' },
    ];
    return {
      timing_source: 'template',
      scenes: photos.map((photo, index) => mediaScene(index + 1, photo, [roles[index]!])),
    };
  }
  if (entry.compositionType === 'meme_caption') {
    const memes = assignments.meme_caption.map((id) => byId(entries, id));
    if (memes.length !== 2) throw new Error('fix-03d: meme_caption требует 2 мема в assignments');
    return {
      timing_source: 'template',
      scenes: [
        mediaScene(1, memes[0]!, [{ slot_id: 'hook_text', role: 'hook' }]),
        mediaScene(2, memes[1]!, [
          { slot_id: 'main_text', role: 'main' },
          { slot_id: 'caption_text', role: 'caption' },
        ]),
        {
          ordinal: 3,
          duration_sec: 5,
          transition: 'fade',
          transition_duration_sec: 0.3,
          background: { type: 'color', color: '#111111' },
          media: [],
          text: [{ slot_id: 'cta', role: 'cta' }],
        },
      ],
    };
  }
  const author = byId(entries, assignments.author_intro_memes.author_video);
  const meme = byId(entries, assignments.author_intro_memes.meme);
  if (author.item.kind !== 'author_video') throw new Error('fix-03d: author_intro_memes author_video имеет неверный kind');
  if (meme.item.kind !== 'meme') throw new Error('fix-03d: author_intro_memes meme имеет неверный kind');
  if (author.item.id === meme.item.id) throw new Error('fix-03d: author_video и meme должны быть разными клипами');
  return {
    timing_source: 'template',
    scenes: [
      mediaScene(1, author, [{ slot_id: 'hook_text', role: 'hook' }]),
      // F-11: переход между author_video и meme — только cut.
      mediaScene(2, meme, [
        { slot_id: 'main_text', role: 'main' },
        { slot_id: 'source_note', role: 'source' },
      ], 'cut'),
      {
        ordinal: 3,
        duration_sec: 5,
        transition: 'fade',
        transition_duration_sec: 0.3,
        background: { type: 'color', color: '#111111' },
        media: [],
        text: [
          { slot_id: 'caption_text', role: 'caption' },
          { slot_id: 'cta', role: 'cta' },
        ],
      },
    ],
  };
}

export interface Fix03dTemplateSeed {
  definition: Fix03dTemplateDefinition;
  spec: TemplateSpec;
}

/** Собирает specs 3 новых активных типов с checksum реальных seed-файлов. */
export function buildFix03dTemplateSpecs(
  entries: PreparedFix03dMedia[],
  manifest: Fix03dManifest,
  options: { version?: 'v1' | 'v2' | 'v3' } = {},
): Fix03dTemplateSeed[] {
  const version = options.version ?? 'v1';
  const definitions =
    version === 'v3'
      ? FIX03D_TEMPLATE_DEFINITIONS_V3
      : version === 'v2'
        ? FIX03D_TEMPLATE_DEFINITIONS_V2
        : FIX03D_TEMPLATE_DEFINITIONS;
  return definitions.map((definition) => {
    const composition = buildComposition(definition, entries, manifest.assignments);
    const spec: TemplateSpec = {
      id: definition.id,
      version,
      title: definition.title,
      description: definition.description,
      category: definition.category,
      language: 'ru',
      durationSec: definition.durationSec,
      sceneCount: definition.sceneCount,
      aspectRatio: '9:16',
      resolution: '1080x1920',
      fps: 30,
      tags: [
        'fix-03d',
        'F-10',
        'F-11',
        'F-01 C',
        ...(version === 'v3' ? ['F-18', 'design-code.v4'] : version === 'v2' ? ['F-18', 'design-code.v3'] : []),
      ],
      slots: definition.slots,
      visualStyle: definition.style,
      textStyle: 'bold',
      colorPalette: ['#111111', '#ffffff', '#ffb703'],
      fonts: ['DejaVu Sans'],
      rights: 'licensed',
      source: 'fix-03d: F-10/F-11 курируемая выборка (2026-12-20)',
      examples: [],
      status: 'active',
      composition_type: definition.compositionType,
      design_code_version: definition.designCodeVersion,
      composition,
    };
    return { definition, spec };
  });
}
