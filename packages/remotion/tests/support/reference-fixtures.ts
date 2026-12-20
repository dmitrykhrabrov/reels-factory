import {
  DESIGN_CODE_V2_VERSION,
  DESIGN_CODE_V3_VERSION,
  type CompositionSlotRole,
  type CompositionType,
  type RenderManifestV2,
} from '@reels/contracts';
import {
  AUTHOR_VIDEO_FILE,
  MEME_FILE,
  PHOTO_FILES,
  makeManifest,
  makeScene,
  mediaRef,
  textSlot,
  type TestMedia,
} from './fixtures';

/**
 * Детерминированные фикстуры эталонных still-кадров Sprint 3.5:
 * 4 типа × (short/max/long-word/zones) + author-intro для author_intro_memes.
 *
 * Медиа — только тестовые (синтетические) файлы; они не заменяют проверку
 * реальных фиксированных медиа/лиц. Все тексты — кириллица/ё, длинные слова,
 * перенос по пиксельной ширине. Вся раскладка повторно проверяется
 * `buildCompositionProps` перед рендером.
 */

export const REFERENCE_VARIANTS = ['short', 'max', 'long-word', 'zones'] as const;
export type BaseReferenceVariant = (typeof REFERENCE_VARIANTS)[number];
/** v2-max/v2-list/v2-b-zones — эталоны design-code.v2 для quote_card v6 (F-09/F-12). */
export type ReferenceVariant =
  | BaseReferenceVariant
  | 'alt-style'
  | 'author-intro'
  | 'v2-max'
  | 'v2-list'
  | 'v2-b-zones'
  | 'v3-max'
  | 'v3-zones'
  | 'v3-list'
  | 'v3-b-zones'
  | 'v3-author-intro';

export interface ReferenceMediaSet {
  photos: TestMedia[];
  meme: TestMedia;
  authorVideo: TestMedia;
}

export const BASE_REFERENCE_MEDIA: ReferenceMediaSet = {
  photos: PHOTO_FILES,
  meme: MEME_FILE,
  authorVideo: AUTHOR_VIDEO_FILE,
};

export interface ReferenceCase {
  id: string;
  fileName: string;
  compositionType: CompositionType;
  variant: ReferenceVariant;
  description: string;
  /** Сцена, в которой стоит смотреть раскладку; 1-based. */
  targetSceneOrdinal: number;
  /** Номер кадра композиции (30 fps, сцены по 1 с). */
  frame: number;
  manifest: RenderManifestV2;
  media: TestMedia[];
}

const PLATE = { color: '#000000', opacity: 0.72 } as const;
const ALT_PLATE = { color: '#0b132b', opacity: 0.84 } as const;
const ALT_STYLE_FONT = 'Liberation Sans';
const ALT_STYLE_FONTS = ['DejaVu Sans', ALT_STYLE_FONT];
const ALT_STYLE_PALETTE = ['#0b132b', '#ffffff', '#ff5a5f'];

// D-12: max/long-word строки согласованы с фактическими advance-ширинами
// DejaVu Sans Bold/Regular по TTF-метрикам (без Chrome); сценарии и лимиты
// design-code.v1 не ослаблены — max по-прежнему заполняет maxLines.
const TEXTS: Record<CompositionSlotRole, Record<BaseReferenceVariant, string>> = {
  hook: {
    short: 'Короткий хук',
    // D-12: прежний max не помещался в 2 строки даже на нижнем пределе 72 px
    // (фактическая ширина DejaVu Sans Bold больше расчётной); max остаётся
    // предельным по строкам, но текст согласован с реальной метрикой.
    max: 'Короткий ролик уважает границы',
    'long-word': 'Высококвалифицированный',
    zones: 'Верхняя зона — hook',
  },
  main: {
    short: 'Короткая мысль',
    max: 'Перенос по пиксельной ширине, кириллица и длинные слова без обрезки текста',
    'long-word': 'Электроэнергетика и высококвалифицированный специалист',
    zones: 'Центральная зона — main',
  },
  quote: {
    short: 'Короткая цитата',
    max: 'Цитата: перенос по пиксельной ширине, кириллица, длинные слова и безопасные зоны.',
    'long-word': '«Съёмка ёлки»: высококвалифицированный специалист и электроэнергетика.',
    zones: 'Центральная зона — quote',
  },
  list: {
    short: 'Внимание к себе\nГраницы\nПросьба о помощи',
    max: 'Внимание к себе\nГраницы\nПросьба о помощи\nОпора на близких\nОтдых без чувства вины',
    'long-word': 'Высококвалифицированный специалист\nЭлектроэнергетика\nГраницы',
    zones: 'Список 1.–3.',
  },
  caption: {
    short: 'Подпись к фото',
    max: 'Подпись к медиа: кириллица, длинные слова и перенос по ширине зоны',
    'long-word': 'Подпись: «Съёмка ёлки» и высококвалифицированный',
    zones: 'Нижняя зона — caption',
  },
  source: {
    short: 'Источник',
    max: 'Источник: кириллица, длинные слова и перенос по ширине зоны',
    'long-word': 'Источник: «Съёмка ёлки» и высококвалифицированный',
    zones: 'Нижняя зона — source',
  },
  cta: {
    short: 'Напиши',
    max: 'Напиши мне и расскажи свою историю сегодня',
    'long-word': 'Напиши мне и расскажи',
    zones: 'CTA — нижняя зона',
  },
};

const ALT_TEXTS: Record<CompositionSlotRole, string> = {
  hook: 'Другой шрифт и палитра',
  main: 'Liberation Sans на тёмной палитре',
  quote: 'Liberation Sans: другая палитра и шрифт',
  list: 'Liberation Sans: список',
  caption: 'Проверка шрифта Liberation Sans',
  source: 'Источник: Liberation Sans',
  cta: 'Напиши мне',
};

const VARIANT_DESCRIPTION: Record<ReferenceVariant, string> = {
  short: 'Короткий текст: hook, центральная зона и CTA; пустой необязательный нижний слот.',
  max: 'Максимальный текст: все физические зоны заполнены, предельные строки design-code.v1.',
  'long-word': 'Длинные слова, кириллица/ё, перенос по пиксельной ширине.',
  zones: 'Все физические зоны подписаны: safe zones и границы контентной области.',
  'alt-style': 'Другая палитра (#0b132b/#ffffff/#ff5a5f) и шрифт Liberation Sans; все физические зоны.',
  'author-intro': 'Авторское видео: текст только в верхней/нижней зонах, центральная область свободна.',
  'v2-max': 'design-code.v2/quote_card v6: quote 48–88 px, до 6 строк (~81 символ).',
  'v2-list': 'design-code.v2/quote_card v6: list-роль, 5 пунктов 1.–5., висячий отступ по ширине маркера (не меньше 48 px).',
  'v2-b-zones': 'design-code.v2/quote_card v6: source y 250..830 и caption y 870..1450 в одной сцене B (фото-фон/подложка).',
  'v3-max': 'design-code.v3: hook 60/3 строки, main/quote 120/6 строк (F-18/B2+H2).',
  'v3-zones': 'design-code.v3: зоны/safe zones по профилю composition_type (hook/main или quote_card).',
  'v3-list': 'design-code.v3: list-роль quote_card — 5 пунктов 1.–5., висячий отступ ≥48 px.',
  'v3-b-zones': 'design-code.v3: source y 250..830 и caption y 870..1450 в одной сцене B на фото-фоне.',
  'v3-author-intro': 'design-code.v3: авторское видео — текст только в верхней/нижней зонах.',
};

/** F-18/B2+H2: max-тексты design-code.v3 — hook 60, main/quote 120, source/caption 80, CTA 60. */
const V3_TEXTS: Record<
  'hook' | 'main' | 'quote' | 'caption' | 'source' | 'cta',
  string
> = {
  hook: 'Как начать разговор\nПросить о помощи, и\nи не бойся сказать о',
  main: 'Просить о поддержке — не слабость: назови чувство словами, выбери человека, которому доверяешь, и попроси помощи сейчас.',
  quote: 'Просить о поддержке — не слабость: назови чувство словами, выбери человека, которому доверяешь, и попроси помощи сейчас.',
  caption: TEXTS.caption.max,
  source: TEXTS.source.max,
  cta: TEXTS.cta.max,
};

const V3_ZONE_TEXTS: Record<'hook' | 'main' | 'quote' | 'caption' | 'source' | 'cta', string> = {
  hook: 'Верхняя зона — hook',
  main: 'Центральная зона — main',
  quote: 'Центральная зона — quote',
  caption: 'Нижняя зона — caption',
  source: 'Нижняя зона — source',
  cta: 'CTA — нижняя зона',
};

function centralRole(type: CompositionType): 'main' | 'quote' {
  return type === 'quote_card' ? 'quote' : 'main';
}

function lowerRole(type: CompositionType): 'caption' | 'source' {
  return type === 'author_intro_memes' || type === 'quote_card' ? 'source' : 'caption';
}

function textRoles(type: CompositionType, variant: BaseReferenceVariant): CompositionSlotRole[] {
  const central = centralRole(type);
  const roles: CompositionSlotRole[] = ['hook', central];
  if (variant !== 'short') roles.push(lowerRole(type));
  roles.push('cta');
  return roles;
}

function variantTexts(
  type: CompositionType,
  variant: BaseReferenceVariant,
  plate: boolean,
): ReturnType<typeof textSlot>[] {
  return textRoles(type, variant).map((role) =>
    textSlot(`${variant}_${role}`, role, TEXTS[role][variant], plate ? PLATE : null),
  );
}

function altStyleTexts(type: CompositionType, plate: boolean): ReturnType<typeof textSlot>[] {
  const roles: CompositionSlotRole[] = ['hook', centralRole(type), lowerRole(type), 'cta'];
  return roles.map((role) =>
    textSlot(`alt_${role}`, role, ALT_TEXTS[role], plate ? ALT_PLATE : null, {
      fontFamily: ALT_STYLE_FONT,
      color: '#ffffff',
    }),
  );
}

function trailerText(slotId: string, role: CompositionSlotRole, content: string, plate: boolean) {
  return textSlot(slotId, role, content, plate ? PLATE : null);
}

function referenceCase(input: {
  compositionType: CompositionType;
  variant: ReferenceVariant;
  targetSceneOrdinal: number;
  scenes: RenderManifestV2['scenes'];
  media: TestMedia[];
  fonts?: string[];
  colorPalette?: string[];
  designCodeVersion?: RenderManifestV2['design_code_version'];
  /** Для quote_micro: отдельное имя кейса при composition_type=quote_card. */
  caseId?: string;
}): ReferenceCase {
  const id = input.caseId ?? `${input.compositionType}-${input.variant}`;
  return {
    id,
    fileName: `${id}.png`,
    compositionType: input.compositionType,
    variant: input.variant,
    description: VARIANT_DESCRIPTION[input.variant],
    targetSceneOrdinal: input.targetSceneOrdinal,
    // Сцена 1 с; 15-й кадр сцены — после fade-in текста (8 кадров), без перехода.
    frame: (input.targetSceneOrdinal - 1) * 30 + 15,
    manifest: makeManifest({
      compositionType: input.compositionType,
      scenes: input.scenes,
      fonts: input.fonts,
      colorPalette: input.colorPalette,
      ...(input.designCodeVersion ? { designCodeVersion: input.designCodeVersion } : {}),
    }),
    media: input.media,
  };
}

function photoSlideshowCases(media: ReferenceMediaSet): ReferenceCase[] {
  const photos = media.photos.slice(0, 3);
  if (photos.length < 3) throw new Error('photo_slideshow: нужно 3 тестовых фото');
  const cases = REFERENCE_VARIANTS.map((variant) => {
    const scenes = [
      makeScene({
        ordinal: 1,
        texts: variantTexts('photo_slideshow', variant, true),
        media: [mediaRef(photos[0]!, 1)],
        transition: 'cut',
        transitionDurationSec: 0,
      }),
      makeScene({
        ordinal: 2,
        texts: [trailerText('trailer_caption', 'caption', 'Второй слайд', true)],
        media: [mediaRef(photos[1]!, 1)],
        transition: 'cut',
        transitionDurationSec: 0,
      }),
      makeScene({
        ordinal: 3,
        texts: [trailerText('trailer_cta', 'cta', 'Напиши', true)],
        media: [mediaRef(photos[2]!, 1)],
        transition: 'cut',
        transitionDurationSec: 0,
      }),
    ];
    return referenceCase({
      compositionType: 'photo_slideshow',
      variant,
      targetSceneOrdinal: 1,
      scenes,
      media: [...photos],
    });
  });
  const altScenes = [
    makeScene({
      ordinal: 1,
      texts: altStyleTexts('photo_slideshow', true),
      media: [mediaRef(photos[0]!, 1)],
      transition: 'cut',
      transitionDurationSec: 0,
    }),
    makeScene({
      ordinal: 2,
      texts: [trailerText('trailer_caption', 'caption', 'Второй слайд', true)],
      media: [mediaRef(photos[1]!, 1)],
      transition: 'cut',
      transitionDurationSec: 0,
    }),
    makeScene({
      ordinal: 3,
      texts: [trailerText('trailer_cta', 'cta', 'Напиши', true)],
      media: [mediaRef(photos[2]!, 1)],
      transition: 'cut',
      transitionDurationSec: 0,
    }),
  ];
  cases.push(
    referenceCase({
      compositionType: 'photo_slideshow',
      variant: 'alt-style',
      targetSceneOrdinal: 1,
      scenes: altScenes,
      media: [...photos],
      fonts: ALT_STYLE_FONTS,
      colorPalette: ALT_STYLE_PALETTE,
    }),
  );
  return cases;
}

function memeCaptionCases(media: ReferenceMediaSet): ReferenceCase[] {
  const cases = REFERENCE_VARIANTS.map((variant) => {
    const scenes = [
      makeScene({
        ordinal: 1,
        texts: variantTexts('meme_caption', variant, true),
        media: [mediaRef(media.meme, 1)],
        transition: 'cut',
        transitionDurationSec: 0,
      }),
      makeScene({
        ordinal: 2,
        texts: [trailerText('trailer_main', 'main', 'Второй мем', true)],
        media: [mediaRef(media.meme, 1)],
        transition: 'cut',
        transitionDurationSec: 0,
      }),
      makeScene({
        ordinal: 3,
        texts: [trailerText('trailer_cta', 'cta', 'Напиши', false)],
        transition: 'cut',
        transitionDurationSec: 0,
      }),
    ];
    return referenceCase({
      compositionType: 'meme_caption',
      variant,
      targetSceneOrdinal: 1,
      scenes,
      media: [media.meme],
    });
  });
  const altScenes = [
    makeScene({
      ordinal: 1,
      texts: altStyleTexts('meme_caption', true),
      media: [mediaRef(media.meme, 1)],
      transition: 'cut',
      transitionDurationSec: 0,
    }),
    makeScene({
      ordinal: 2,
      texts: [trailerText('trailer_main', 'main', 'Второй мем', true)],
      media: [mediaRef(media.meme, 1)],
      transition: 'cut',
      transitionDurationSec: 0,
    }),
    makeScene({
      ordinal: 3,
      texts: [trailerText('trailer_cta', 'cta', 'Напиши', false)],
      transition: 'cut',
      transitionDurationSec: 0,
    }),
  ];
  cases.push(
    referenceCase({
      compositionType: 'meme_caption',
      variant: 'alt-style',
      targetSceneOrdinal: 1,
      scenes: altScenes,
      media: [media.meme],
      fonts: ALT_STYLE_FONTS,
      colorPalette: ALT_STYLE_PALETTE,
    }),
  );
  return cases;
}

function authorIntroCases(media: ReferenceMediaSet): ReferenceCase[] {
  const contentCases = REFERENCE_VARIANTS.map((variant) => {
    const scenes = [
      makeScene({
        ordinal: 1,
        texts: [trailerText('intro_hook', 'hook', 'Вступление автора', true)],
        media: [mediaRef(media.authorVideo, 1)],
        transition: 'cut',
        transitionDurationSec: 0,
      }),
      makeScene({
        ordinal: 2,
        texts: variantTexts('author_intro_memes', variant, true),
        media: [mediaRef(media.meme, 1)],
        transition: 'cut',
        transitionDurationSec: 0,
      }),
      makeScene({
        ordinal: 3,
        texts: [trailerText('trailer_cta', 'cta', 'Напиши', false)],
        transition: 'cut',
        transitionDurationSec: 0,
      }),
    ];
    return referenceCase({
      compositionType: 'author_intro_memes',
      variant,
      targetSceneOrdinal: 2,
      scenes,
      media: [media.authorVideo, media.meme],
    });
  });

  const altScenes = [
    makeScene({
      ordinal: 1,
      texts: [trailerText('intro_hook', 'hook', 'Вступление автора', true)],
      media: [mediaRef(media.authorVideo, 1)],
      transition: 'cut',
      transitionDurationSec: 0,
    }),
    makeScene({
      ordinal: 2,
      texts: altStyleTexts('author_intro_memes', true),
      media: [mediaRef(media.meme, 1)],
      transition: 'cut',
      transitionDurationSec: 0,
    }),
    makeScene({
      ordinal: 3,
      texts: [trailerText('trailer_cta', 'cta', 'Напиши', false)],
      transition: 'cut',
      transitionDurationSec: 0,
    }),
  ];
  const altCase = referenceCase({
    compositionType: 'author_intro_memes',
    variant: 'alt-style',
    targetSceneOrdinal: 2,
    scenes: altScenes,
    media: [media.authorVideo, media.meme],
    fonts: ALT_STYLE_FONTS,
    colorPalette: ALT_STYLE_PALETTE,
  });

  const introScenes = [
    makeScene({
      ordinal: 1,
      texts: [
        trailerText('intro_hook', 'hook', 'Вступление автора', true),
        trailerText('intro_cta', 'cta', 'Смотри далее', true),
      ],
      media: [mediaRef(media.authorVideo, 1)],
      transition: 'cut',
      transitionDurationSec: 0,
    }),
    makeScene({
      ordinal: 2,
      texts: [trailerText('trailer_main', 'main', 'Комментарий к модулю', true)],
      media: [mediaRef(media.meme, 1)],
      transition: 'cut',
      transitionDurationSec: 0,
    }),
    makeScene({
      ordinal: 3,
      texts: [trailerText('trailer_cta', 'cta', 'Подпишись', false)],
      transition: 'cut',
      transitionDurationSec: 0,
    }),
  ];
  const introCase = referenceCase({
    compositionType: 'author_intro_memes',
    variant: 'author-intro',
    targetSceneOrdinal: 1,
    scenes: introScenes,
    media: [media.authorVideo, media.meme],
  });
  return [...contentCases, altCase, introCase];
}

function quoteCardCases(media: ReferenceMediaSet): ReferenceCase[] {
  const photo = media.photos[0];
  if (!photo) throw new Error('quote_card: нет тестового фото для variants=zones');
  const cases = REFERENCE_VARIANTS.map((variant) => {
    // Цветной фон — short/max/long-word; зоны — на фото, чтобы проверить подложку/скрим.
    const withPhoto = variant === 'zones';
    const scenes = [
      makeScene({
        ordinal: 1,
        texts: variantTexts('quote_card', variant, withPhoto),
        ...(withPhoto ? { media: [mediaRef(photo, 1)] } : {}),
        transition: 'cut',
        transitionDurationSec: 0,
      }),
      makeScene({
        ordinal: 2,
        texts: [trailerText('trailer_quote', 'quote', 'Короткая цитата', false)],
        transition: 'cut',
        transitionDurationSec: 0,
      }),
      makeScene({
        ordinal: 3,
        texts: [trailerText('trailer_cta', 'cta', 'Напиши', false)],
        transition: 'cut',
        transitionDurationSec: 0,
      }),
    ];
    return referenceCase({
      compositionType: 'quote_card',
      variant,
      targetSceneOrdinal: 1,
      scenes,
      media: withPhoto ? [photo] : [],
    });
  });
  const altScenes = [
    makeScene({
      ordinal: 1,
      texts: altStyleTexts('quote_card', false),
      background: { type: 'color', color: '#0b132b' },
      transition: 'cut',
      transitionDurationSec: 0,
    }),
    makeScene({
      ordinal: 2,
      texts: [trailerText('trailer_quote', 'quote', 'Короткая цитата', false)],
      transition: 'cut',
      transitionDurationSec: 0,
    }),
    makeScene({
      ordinal: 3,
      texts: [trailerText('trailer_cta', 'cta', 'Напиши', false)],
      transition: 'cut',
      transitionDurationSec: 0,
    }),
  ];
  cases.push(
    referenceCase({
      compositionType: 'quote_card',
      variant: 'alt-style',
      targetSceneOrdinal: 1,
      scenes: altScenes,
      media: [],
      fonts: ALT_STYLE_FONTS,
      colorPalette: ALT_STYLE_PALETTE,
    }),
  );
  return cases;
}

/**
 * F-09/F-12: эталоны design-code.v2 для quote_card v6 — 4 сцены
 * (hook → quote|list → source+caption одной сценой B → CTA), safe zones 250/350/60.
 */
function quoteCardV2Cases(media: ReferenceMediaSet): ReferenceCase[] {
  const photo = media.photos[0];
  const hookText = 'Короткий ролик уважает границы';
  const quoteMaxText = 'Цитата: перенос по пиксельной ширине, кириллица, длинные слова и безопасные зоны.';
  const sourceText = 'Источник: кириллица, длинные слова и перенос по ширине зоны';
  const captionText = 'Подпись к медиа: кириллица, длинные слова и перенос по ширине зоны';
  // Пять пунктов — максимум list-роли (S35-27): эталон должен показывать 1.–5.,
  // а не только три пункта.
  const listText = TEXTS.list.max;
  const build = (opts: {
    id: string;
    variant: ReferenceVariant;
    middle: ReturnType<typeof textSlot>[];
    targetSceneOrdinal: number;
    withPhoto: boolean;
    description?: string;
  }): ReferenceCase => {
    const scenes = [
      makeScene({
        ordinal: 1,
        texts: [textSlot('hook_text', 'hook', hookText, opts.withPhoto ? PLATE : null, {
          designCodeVersion: DESIGN_CODE_V2_VERSION,
        })],
        ...(opts.withPhoto ? { media: [mediaRef(photo!, 1)] } : {}),
        transition: 'cut',
        transitionDurationSec: 0,
      }),
      makeScene({
        ordinal: 2,
        texts: opts.middle,
        ...(opts.withPhoto ? { media: [mediaRef(photo!, 1)] } : {}),
        transition: 'cut',
        transitionDurationSec: 0,
      }),
      makeScene({
        ordinal: 3,
        texts: [
          textSlot('source_note', 'source', sourceText, opts.withPhoto ? PLATE : null, {
            designCodeVersion: DESIGN_CODE_V2_VERSION,
          }),
          textSlot('caption_text', 'caption', captionText, opts.withPhoto ? PLATE : null, {
            designCodeVersion: DESIGN_CODE_V2_VERSION,
          }),
        ],
        ...(opts.withPhoto ? { media: [mediaRef(photo!, 1)] } : {}),
        transition: 'cut',
        transitionDurationSec: 0,
      }),
      makeScene({
        ordinal: 4,
        texts: [textSlot('cta', 'cta', 'Напиши', null, { designCodeVersion: DESIGN_CODE_V2_VERSION })],
        transition: 'cut',
        transitionDurationSec: 0,
      }),
    ];
    return referenceCase({
      compositionType: 'quote_card',
      variant: opts.variant,
      targetSceneOrdinal: opts.targetSceneOrdinal,
      scenes,
      media: opts.withPhoto ? [photo!] : [],
      designCodeVersion: DESIGN_CODE_V2_VERSION,
    });
  };
  return [
    build({
      id: 'quote_card-v2-max',
      variant: 'v2-max',
      targetSceneOrdinal: 2,
      withPhoto: false,
      middle: [
        textSlot('quote_text', 'quote', quoteMaxText, null, { designCodeVersion: DESIGN_CODE_V2_VERSION }),
      ],
    }),
    build({
      id: 'quote_card-v2-list',
      variant: 'v2-list',
      targetSceneOrdinal: 2,
      withPhoto: false,
      middle: [
        textSlot('list_text', 'list', listText, null, { designCodeVersion: DESIGN_CODE_V2_VERSION }),
      ],
    }),
    build({
      id: 'quote_card-v2-b-zones',
      variant: 'v2-b-zones',
      targetSceneOrdinal: 3,
      withPhoto: true,
      middle: [
        textSlot('quote_text', 'quote', quoteMaxText, PLATE, { designCodeVersion: DESIGN_CODE_V2_VERSION }),
      ],
    }),
  ];
}

/** F-18/B2+H2: v3-эталоны для main-группы (photo_slideshow/meme_caption/author_intro_memes). */
function v3MainCases(type: CompositionType, media: ReferenceMediaSet): ReferenceCase[] {
  const result: ReferenceCase[] = [];
  const { photos, meme, authorVideo } = media;
  const plate = PLATE;
  for (const variant of ['v3-max', 'v3-zones'] as const) {
    const textFor = (role: keyof typeof V3_TEXTS, slotId: string) => {
      const content = variant === 'v3-max' ? V3_TEXTS[role] : V3_ZONE_TEXTS[role];
      return textSlot(slotId, role, content, plate, {
        designCodeVersion: DESIGN_CODE_V3_VERSION,
        compositionType: type,
      });
    };
    if (type === 'author_intro_memes') {
      result.push(
        referenceCase({
          compositionType: type,
          variant,
          targetSceneOrdinal: 2,
          designCodeVersion: DESIGN_CODE_V3_VERSION,
          scenes: [
            makeScene({
              ordinal: 1,
              texts: [textSlot('intro_hook', 'hook', 'Вступление автора', plate, { designCodeVersion: DESIGN_CODE_V3_VERSION, compositionType: type })],
              media: [mediaRef(authorVideo, 1)],
              transition: 'cut',
              transitionDurationSec: 0,
            }),
            makeScene({
              ordinal: 2,
              texts: [
                textFor('hook', `${variant}_hook`),
                textFor('main', `${variant}_main`),
                textFor('source', `${variant}_source`),
                textFor('cta', `${variant}_cta`),
              ],
              media: [mediaRef(meme, 1)],
              transition: 'cut',
              transitionDurationSec: 0,
            }),
            makeScene({
              ordinal: 3,
              texts: [textSlot('trailer_cta', 'cta', 'Напиши', null, { designCodeVersion: DESIGN_CODE_V3_VERSION, compositionType: type })],
              transition: 'cut',
              transitionDurationSec: 0,
            }),
          ],
          media: [authorVideo, meme],
        }),
      );
      continue;
    }
    const firstMedia = type === 'photo_slideshow' ? mediaRef(photos[0]!, 1) : mediaRef(meme, 1);
    const secondMedia = type === 'photo_slideshow' ? mediaRef(photos[1]!, 1) : mediaRef(meme, 1);
    const thirdMedia = type === 'photo_slideshow' ? mediaRef(photos[2]!, 1) : undefined;
    result.push(
      referenceCase({
        compositionType: type,
        variant,
        targetSceneOrdinal: 1,
        designCodeVersion: DESIGN_CODE_V3_VERSION,
        scenes: [
          makeScene({
            ordinal: 1,
            texts: [
              textFor('hook', `${variant}_hook`),
              textFor('main', `${variant}_main`),
              textFor('caption', `${variant}_caption`),
              textFor('cta', `${variant}_cta`),
            ],
            media: [firstMedia],
            transition: 'cut',
            transitionDurationSec: 0,
          }),
          makeScene({
            ordinal: 2,
            texts: [
              textSlot('trailer_caption', 'caption', 'Второй слайд', plate, {
                designCodeVersion: DESIGN_CODE_V3_VERSION,
                compositionType: type,
              }),
            ],
            media: [secondMedia],
            transition: 'cut',
            transitionDurationSec: 0,
          }),
          makeScene({
            ordinal: 3,
            texts: [textSlot('trailer_cta', 'cta', 'Напиши', thirdMedia ? plate : null, { designCodeVersion: DESIGN_CODE_V3_VERSION, compositionType: type })],
            ...(thirdMedia ? { media: [thirdMedia] } : {}),
            transition: 'cut',
            transitionDurationSec: 0,
          }),
        ],
        media: type === 'photo_slideshow' ? [...photos] : [meme],
      }),
    );
  }
  return result;
}

/** F-18: v3-эталоны quote_card (v7) и quote_micro (v6). */
function quoteCardV3Cases(media: ReferenceMediaSet): ReferenceCase[] {
  const photo = media.photos[0]!;
  const maxScenes = (withPhoto: boolean): RenderManifestV2['scenes'] => [
    makeScene({
      ordinal: 1,
      texts: [textSlot('hook_text', 'hook', V3_TEXTS.hook, withPhoto ? PLATE : null, { designCodeVersion: DESIGN_CODE_V3_VERSION, compositionType: 'quote_card' })],
      ...(withPhoto ? { media: [mediaRef(photo, 1)] } : {}),
      transition: 'cut',
      transitionDurationSec: 0,
    }),
    makeScene({
      ordinal: 2,
      texts: [textSlot('quote_text', 'quote', V3_TEXTS.quote, withPhoto ? PLATE : null, { designCodeVersion: DESIGN_CODE_V3_VERSION, compositionType: 'quote_card' })],
      ...(withPhoto ? { media: [mediaRef(photo, 1)] } : {}),
      transition: 'cut',
      transitionDurationSec: 0,
    }),
    makeScene({
      ordinal: 3,
      texts: [
        textSlot('source_note', 'source', V3_TEXTS.source, withPhoto ? PLATE : null, { designCodeVersion: DESIGN_CODE_V3_VERSION, compositionType: 'quote_card' }),
        textSlot('caption_text', 'caption', V3_TEXTS.caption, withPhoto ? PLATE : null, { designCodeVersion: DESIGN_CODE_V3_VERSION, compositionType: 'quote_card' }),
      ],
      ...(withPhoto ? { media: [mediaRef(photo, 1)] } : {}),
      transition: 'cut',
      transitionDurationSec: 0,
    }),
    makeScene({
      ordinal: 4,
      texts: [textSlot('cta', 'cta', V3_TEXTS.cta, null, { designCodeVersion: DESIGN_CODE_V3_VERSION, compositionType: 'quote_card' })],
      transition: 'cut',
      transitionDurationSec: 0,
    }),
  ];
  return [
    referenceCase({
      compositionType: 'quote_card',
      variant: 'v3-max',
      targetSceneOrdinal: 2,
      designCodeVersion: DESIGN_CODE_V3_VERSION,
      scenes: maxScenes(false),
      media: [],
    }),
    referenceCase({
      compositionType: 'quote_card',
      variant: 'v3-zones',
      targetSceneOrdinal: 1,
      designCodeVersion: DESIGN_CODE_V3_VERSION,
      scenes: [
        makeScene({
          ordinal: 1,
          texts: [
            textSlot('zones_hook', 'hook', V3_ZONE_TEXTS.hook, null, { designCodeVersion: DESIGN_CODE_V3_VERSION, compositionType: 'quote_card' }),
            textSlot('zones_quote', 'quote', V3_ZONE_TEXTS.quote, null, { designCodeVersion: DESIGN_CODE_V3_VERSION, compositionType: 'quote_card' }),
            textSlot('zones_cta', 'cta', V3_ZONE_TEXTS.cta, null, { designCodeVersion: DESIGN_CODE_V3_VERSION, compositionType: 'quote_card' }),
          ],
          transition: 'cut',
          transitionDurationSec: 0,
        }),
        makeScene({
          ordinal: 2,
          texts: [textSlot('trailer_quote', 'quote', 'Короткая цитата', null, { designCodeVersion: DESIGN_CODE_V3_VERSION, compositionType: 'quote_card' })],
          transition: 'cut',
          transitionDurationSec: 0,
        }),
        makeScene({
          ordinal: 3,
          texts: [textSlot('trailer_cta', 'cta', 'Напиши', null, { designCodeVersion: DESIGN_CODE_V3_VERSION, compositionType: 'quote_card' })],
          transition: 'cut',
          transitionDurationSec: 0,
        }),
      ],
      media: [],
    }),
    referenceCase({
      compositionType: 'quote_card',
      variant: 'v3-list',
      targetSceneOrdinal: 2,
      designCodeVersion: DESIGN_CODE_V3_VERSION,
      scenes: [
        makeScene({
          ordinal: 1,
          texts: [textSlot('hook_text', 'hook', V3_TEXTS.hook, null, { designCodeVersion: DESIGN_CODE_V3_VERSION, compositionType: 'quote_card' })],
          transition: 'cut',
          transitionDurationSec: 0,
        }),
        makeScene({
          ordinal: 2,
          texts: [textSlot('list_text', 'list', TEXTS.list.max, null, { designCodeVersion: DESIGN_CODE_V3_VERSION, compositionType: 'quote_card' })],
          transition: 'cut',
          transitionDurationSec: 0,
        }),
        makeScene({
          ordinal: 3,
          texts: [textSlot('source_note', 'source', V3_TEXTS.source, null, { designCodeVersion: DESIGN_CODE_V3_VERSION, compositionType: 'quote_card' })],
          transition: 'cut',
          transitionDurationSec: 0,
        }),
        makeScene({
          ordinal: 4,
          texts: [textSlot('cta', 'cta', V3_TEXTS.cta, null, { designCodeVersion: DESIGN_CODE_V3_VERSION, compositionType: 'quote_card' })],
          transition: 'cut',
          transitionDurationSec: 0,
        }),
      ],
      media: [],
    }),
    referenceCase({
      compositionType: 'quote_card',
      variant: 'v3-b-zones',
      targetSceneOrdinal: 3,
      designCodeVersion: DESIGN_CODE_V3_VERSION,
      scenes: maxScenes(true),
      media: [photo],
    }),
    referenceCase({
      compositionType: 'quote_card',
      variant: 'v3-max',
      caseId: 'quote_micro-v3-max',
      targetSceneOrdinal: 2,
      designCodeVersion: DESIGN_CODE_V3_VERSION,
      scenes: [
        makeScene({
          ordinal: 1,
          texts: [textSlot('hook_text', 'hook', V3_TEXTS.hook, null, { designCodeVersion: DESIGN_CODE_V3_VERSION, compositionType: 'quote_card' })],
          transition: 'cut',
          transitionDurationSec: 0,
        }),
        makeScene({
          ordinal: 2,
          texts: [textSlot('quote_text', 'quote', V3_TEXTS.quote, null, { designCodeVersion: DESIGN_CODE_V3_VERSION, compositionType: 'quote_card' })],
          transition: 'cut',
          transitionDurationSec: 0,
        }),
        makeScene({
          ordinal: 3,
          texts: [textSlot('cta', 'cta', V3_TEXTS.cta, null, { designCodeVersion: DESIGN_CODE_V3_VERSION, compositionType: 'quote_card' })],
          transition: 'cut',
          transitionDurationSec: 0,
        }),
      ],
      media: [],
    }),
  ];
}

/** F-18: v3 author-intro (текст только в верхней/нижней зонах авторского видео). */
function authorIntroV3Case(media: ReferenceMediaSet): ReferenceCase {
  const scenes = [
    makeScene({
      ordinal: 1,
      texts: [
        textSlot('intro_hook', 'hook', V3_TEXTS.hook, PLATE, { designCodeVersion: DESIGN_CODE_V3_VERSION, compositionType: 'author_intro_memes' }),
        textSlot('intro_cta', 'cta', TEXTS.cta.max, PLATE, { designCodeVersion: DESIGN_CODE_V3_VERSION, compositionType: 'author_intro_memes' }),
      ],
      media: [mediaRef(media.authorVideo, 1)],
      transition: 'cut',
      transitionDurationSec: 0,
    }),
    makeScene({
      ordinal: 2,
      texts: [textSlot('trailer_main', 'main', 'Комментарий к модулю', PLATE, { designCodeVersion: DESIGN_CODE_V3_VERSION, compositionType: 'author_intro_memes' })],
      media: [mediaRef(media.meme, 1)],
      transition: 'cut',
      transitionDurationSec: 0,
    }),
    makeScene({
      ordinal: 3,
      texts: [textSlot('trailer_cta', 'cta', 'Напиши', null, { designCodeVersion: DESIGN_CODE_V3_VERSION, compositionType: 'author_intro_memes' })],
      transition: 'cut',
      transitionDurationSec: 0,
    }),
  ];
  return referenceCase({
    compositionType: 'author_intro_memes',
    variant: 'v3-author-intro',
    targetSceneOrdinal: 1,
    designCodeVersion: DESIGN_CODE_V3_VERSION,
    scenes,
    media: [media.authorVideo, media.meme],
  });
}

/** Полный детерминированный набор эталонных кадров. */
export function buildReferenceCases(media: ReferenceMediaSet = BASE_REFERENCE_MEDIA): ReferenceCase[] {
  return [
    ...photoSlideshowCases(media),
    ...memeCaptionCases(media),
    ...authorIntroCases(media),
    ...quoteCardCases(media),
    ...quoteCardV2Cases(media),
    ...v3MainCases('photo_slideshow', media),
    ...v3MainCases('meme_caption', media),
    ...v3MainCases('author_intro_memes', media),
    ...quoteCardV3Cases(media),
    authorIntroV3Case(media),
  ];
}
