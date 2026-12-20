/**
 * Нормативный дизайн-код Sprint 3.5 (`design-code.v1`).
 *
 * Модуль общий для backend-валидации (`apps/api`) и будущего Remotion-рендерера
 * (`apps/renderer`): safe zones, роли/зоны текста, шкала шрифтов, интерлиньяж,
 * лимиты строк/высоты, перенос по пиксельной ширине, автоуменьшение с нижним
 * пределом, контраст, allowlist шрифтов и переходов.
 *
 * Только чистые функции и константы: без Node/браузерных API, без сети, без
 * времени и случайности. Одинаковый вход даёт одинаковый результат.
 * Значения — `learn/final-project/tz-sprint-3.5.md` §2.
 */

import { FONT_ADVANCE_RANGES, FONT_ADVANCE_TABLES } from './font-advance';

// ---------------------------------------------------------------- версии и закрытые списки

/**
 * F-09/F-12: design-code.v1 остаётся для существующих шаблонов/других типов,
 * design-code.v2 — норматив для новых `quote_card` v6 (list-роль, длинные
 * строки, source/caption двумя зонами в одной сцене). Safe zones/v1 не меняются.
 */
export const DESIGN_CODE_V1_VERSION = 'design-code.v1' as const;
export const DESIGN_CODE_V2_VERSION = 'design-code.v2' as const;
/**
 * F-18/B2+H2: design-code.v3 — аддитивная версия для активных seed-версий всех
 * 4 типов: hook 3 строки/60, main 6 строк/120, quote/list как v2, source/caption/
 * cta — по профилю composition_type. Safe zones/v1/v2 не меняются.
 */
export const DESIGN_CODE_V3_VERSION = 'design-code.v3' as const;
/**
 * F-18 residual (job 802bd7d1): design-code.v4 — аддитивная версия, которая
 * выравнивает зоны под реальную ёмкость бюджетов hook 60/72 и caption 80/42:
 * hook до 4 строк (340 px), caption/source до 4 строк (210 px), CTA до 3 строк,
 * main/quote/list сдвинуты ниже hook (y 630). Safe zones/content area не меняются.
 */
export const DESIGN_CODE_V4_VERSION = 'design-code.v4' as const;
export const DESIGN_CODE_VERSIONS = [
  DESIGN_CODE_V1_VERSION,
  DESIGN_CODE_V2_VERSION,
  DESIGN_CODE_V3_VERSION,
  DESIGN_CODE_V4_VERSION,
] as const;
export type DesignCodeVersion = (typeof DESIGN_CODE_VERSIONS)[number];
/** v1 — версия по умолчанию для существующих шаблонов/других типов. */
export const DESIGN_CODE_VERSION = DESIGN_CODE_V1_VERSION;

export function isDesignCodeVersion(value: unknown): value is DesignCodeVersion {
  return typeof value === 'string' && (DESIGN_CODE_VERSIONS as readonly string[]).includes(value);
}

/** Версия бандла композиций; фиксируется в RenderManifest v2. */
export const RENDERER_BUNDLE_VERSION = 'composition-bundle.v1' as const;

export const COMPOSITION_TYPES = [
  'photo_slideshow',
  'meme_caption',
  'author_intro_memes',
  'quote_card',
] as const;
export type CompositionType = (typeof COMPOSITION_TYPES)[number];

export const TEMPLATE_MEDIA_KINDS = ['photo', 'video', 'meme', 'author_video'] as const;
export type TemplateMediaKind = (typeof TEMPLATE_MEDIA_KINDS)[number];

export const TEMPLATE_MEDIA_STATUSES = ['active', 'archived'] as const;
export type TemplateMediaStatus = (typeof TEMPLATE_MEDIA_STATUSES)[number];

export const COMPOSITION_SLOT_ROLES = ['hook', 'main', 'quote', 'list', 'caption', 'source', 'cta'] as const;
export type CompositionSlotRole = (typeof COMPOSITION_SLOT_ROLES)[number];

export const COMPOSITION_TRANSITIONS = ['cut', 'fade', 'slide', 'wipe', 'zoom'] as const;
export type CompositionTransition = (typeof COMPOSITION_TRANSITIONS)[number];

// ---------------------------------------------------------------- дизайн-код v1

export const CANVAS = { width: 1080, height: 1920, fps: 30 } as const;

/** Безопасная зона: 250 px сверху, 350 px снизу, 60 px по бокам. */
export const SAFE_ZONES = { top: 250, bottom: 350, side: 60 } as const;

/** Контентная область: x 60..1020, y 250..1570 (960×1320). */
export const CONTENT_AREA = { x: 60, y: 250, width: 960, height: 1320 } as const;

export interface TextZoneSpec {
  /** Имя физической зоны дизайн-кода (v1: source делит caption; v2: зоны раздельны). */
  zone: CompositionSlotRole;
  x: number;
  y: number;
  width: number;
  height: number;
  /** Верхняя граница шкалы роли. */
  fontSizeMaxPx: number;
  /** Нижняя граница шкалы роли (справочно; автоуменьшение идёт до lowerBoundPx). */
  fontSizeMinPx: number;
  /** Нижний предел автоуменьшения; ниже — TEXT_OVERFLOW. */
  fontSizeLowerBoundPx: number;
  lineHeight: number;
  maxLines: number;
  fontWeight: number;
}

/**
 * Зоны текста (TZ §2.1). Координаты: x 60..1020; зоны не пересекаются,
 * между ними зазор 40 px (560→600, 1160→1200, 1330→1370).
 */
export const TEXT_ZONE_SPECS: Record<Exclude<CompositionSlotRole, 'list'>, TextZoneSpec> = {
  hook: {
    zone: 'hook',
    x: 60,
    y: 250,
    width: 960,
    height: 310,
    fontSizeMaxPx: 112,
    fontSizeMinPx: 88,
    fontSizeLowerBoundPx: 72,
    lineHeight: 1.15,
    maxLines: 2,
    fontWeight: 800,
  },
  main: {
    zone: 'main',
    x: 60,
    y: 600,
    width: 960,
    height: 560,
    fontSizeMaxPx: 80,
    fontSizeMinPx: 56,
    fontSizeLowerBoundPx: 48,
    lineHeight: 1.2,
    maxLines: 3,
    fontWeight: 700,
  },
  quote: {
    zone: 'quote',
    x: 60,
    y: 600,
    width: 960,
    height: 560,
    fontSizeMaxPx: 88,
    fontSizeMinPx: 64,
    fontSizeLowerBoundPx: 56,
    lineHeight: 1.2,
    maxLines: 4,
    fontWeight: 700,
  },
  caption: {
    zone: 'caption',
    x: 60,
    y: 1200,
    width: 960,
    height: 130,
    fontSizeMaxPx: 52,
    fontSizeMinPx: 42,
    fontSizeLowerBoundPx: 42,
    lineHeight: 1.2,
    maxLines: 2,
    fontWeight: 500,
  },
  source: {
    zone: 'caption',
    x: 60,
    y: 1200,
    width: 960,
    height: 130,
    fontSizeMaxPx: 52,
    fontSizeMinPx: 42,
    fontSizeLowerBoundPx: 42,
    lineHeight: 1.2,
    maxLines: 2,
    fontWeight: 500,
  },
  cta: {
    zone: 'cta',
    x: 60,
    y: 1370,
    width: 960,
    height: 200,
    fontSizeMaxPx: 72,
    fontSizeMinPx: 56,
    fontSizeLowerBoundPx: 48,
    lineHeight: 1.2,
    maxLines: 2,
    fontWeight: 700,
  },
};

/**
 * F-09/F-12: role `list` — нумерация 1.–5., до 6 строк.
 * `hangingIndentPx` — минимальный висячий отступ; фактический отступ не меньше
 * ширины маркера с пробелом при выбранном шрифте/размере (см. `listHangingIndentPx`),
 * иначе маркер «1.» наезжает на текст и переразбивает строки иначе, чем в манифесте.
 */
export const LIST_SPEC = { maxItems: 5, hangingIndentPx: 48 } as const;

/**
 * Фактический висячий отступ list-слота: максимум из базовых 48 px и ширины
 * самого широкого маркера `1.`–`5.` вместе с пробелом. Шрифт/вес/размер должны
 * совпадать с раскладкой; расчёт детерминированный (design-delegated fix S35-27).
 */
export function listHangingIndentPx(options: {
  fontFamily: string;
  fontWeight: number;
  fontSizePx: number;
}): number {
  let widest: number = LIST_SPEC.hangingIndentPx;
  for (let index = 1; index <= LIST_SPEC.maxItems; index += 1) {
    widest = Math.max(widest, measureTextWidthPx(`${index}. `, options));
  }
  return Math.ceil(widest);
}

/**
 * Зоны design-code.v2 (TZ §2.1.1): safe zones 250/350/60 и контентная область
 * 960×1320 не меняются; quote 48–88/5–6, list 48–64/6, source/caption —
 * две отдельные зоны в одной сцене B (source y 250..830, caption y 870..1450),
 * cta 42–72/3.
 */
export const TEXT_ZONE_SPECS_V2: Record<CompositionSlotRole, TextZoneSpec> = {
  hook: {
    zone: 'hook',
    x: 60,
    y: 250,
    width: 960,
    height: 310,
    fontSizeMaxPx: 112,
    fontSizeMinPx: 88,
    fontSizeLowerBoundPx: 72,
    lineHeight: 1.15,
    maxLines: 2,
    fontWeight: 800,
  },
  main: {
    zone: 'main',
    x: 60,
    y: 600,
    width: 960,
    height: 560,
    fontSizeMaxPx: 80,
    fontSizeMinPx: 56,
    fontSizeLowerBoundPx: 48,
    lineHeight: 1.2,
    maxLines: 3,
    fontWeight: 700,
  },
  quote: {
    zone: 'quote',
    x: 60,
    y: 600,
    width: 960,
    height: 560,
    fontSizeMaxPx: 88,
    fontSizeMinPx: 48,
    fontSizeLowerBoundPx: 48,
    lineHeight: 1.2,
    maxLines: 6,
    fontWeight: 700,
  },
  list: {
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
    fontWeight: 700,
  },
  caption: {
    zone: 'caption',
    x: 60,
    y: 870,
    width: 960,
    height: 580,
    fontSizeMaxPx: 52,
    fontSizeMinPx: 42,
    fontSizeLowerBoundPx: 42,
    lineHeight: 1.2,
    maxLines: 6,
    fontWeight: 500,
  },
  source: {
    zone: 'source',
    x: 60,
    y: 250,
    width: 960,
    height: 580,
    fontSizeMaxPx: 52,
    fontSizeMinPx: 42,
    fontSizeLowerBoundPx: 42,
    lineHeight: 1.2,
    maxLines: 6,
    fontWeight: 500,
  },
  cta: {
    zone: 'cta',
    x: 60,
    y: 1310,
    width: 960,
    height: 260,
    fontSizeMaxPx: 72,
    fontSizeMinPx: 42,
    fontSizeLowerBoundPx: 42,
    lineHeight: 1.2,
    maxLines: 3,
    fontWeight: 700,
  },
};

/**
 * F-18/B2+H2: зоны design-code.v3 — резолвер по профилю composition_type.
 * Профиль `quote_card` (quote_card/quote_micro) использует v2-зоны quote/list/
 * source/caption/cta; профиль `main` (photo_slideshow/meme_caption/
 * author_intro_memes) — v1-зоны caption/source/cta. hook/main — расширены
 * (3 строки/6 строк). Safe zones/content area не меняются.
 */
export const TEXT_ZONE_SPECS_V3: {
  quote_card: Partial<Record<CompositionSlotRole, TextZoneSpec>>;
  main: Partial<Record<CompositionSlotRole, TextZoneSpec>>;
} = {
  quote_card: {
    hook: {
      ...TEXT_ZONE_SPECS_V2.hook,
      maxLines: 3,
    },
    main: {
      ...TEXT_ZONE_SPECS_V2.main,
      maxLines: 6,
    },
    quote: { ...TEXT_ZONE_SPECS_V2.quote },
    list: { ...TEXT_ZONE_SPECS_V2.list },
    source: { ...TEXT_ZONE_SPECS_V2.source },
    caption: { ...TEXT_ZONE_SPECS_V2.caption },
    cta: { ...TEXT_ZONE_SPECS_V2.cta },
  },
  main: {
    hook: {
      ...TEXT_ZONE_SPECS_V2.hook,
      maxLines: 3,
    },
    main: {
      ...TEXT_ZONE_SPECS_V2.main,
      maxLines: 6,
    },
    caption: { ...TEXT_ZONE_SPECS.caption },
    source: { ...TEXT_ZONE_SPECS.source },
    cta: { ...TEXT_ZONE_SPECS.cta },
  },
};

/**
 * F-18 residual: зоны design-code.v4 — та же профильная схема, что v3, но
 * геометрия согласована с ёмкостью: hook 4 строки (340 px) вмещает 60 символов
 * на нижнем пределе 72 px, caption/source 4 строки (210 px) — 80 символов на
 * 42 px, CTA 3 строки (200 px) — 60 символов на 48 px. main/quote/list
 * начинаются с y 630 (после hook y 250..590 + зазор 40).
 */
export const TEXT_ZONE_SPECS_V4: {
  quote_card: Partial<Record<CompositionSlotRole, TextZoneSpec>>;
  main: Partial<Record<CompositionSlotRole, TextZoneSpec>>;
} = {
  quote_card: {
    hook: { ...TEXT_ZONE_SPECS_V2.hook, height: 340, maxLines: 4 },
    main: { ...TEXT_ZONE_SPECS_V2.main, y: 630, height: 450, maxLines: 6 },
    quote: { ...TEXT_ZONE_SPECS_V2.quote, y: 630 },
    list: { ...TEXT_ZONE_SPECS_V2.list, y: 630 },
    source: { ...TEXT_ZONE_SPECS_V2.source },
    caption: { ...TEXT_ZONE_SPECS_V2.caption },
    cta: { ...TEXT_ZONE_SPECS_V2.cta },
  },
  main: {
    hook: { ...TEXT_ZONE_SPECS_V2.hook, height: 340, maxLines: 4 },
    main: { ...TEXT_ZONE_SPECS_V2.main, y: 630, height: 450, maxLines: 6 },
    caption: { ...TEXT_ZONE_SPECS.caption, y: 1120, height: 210, maxLines: 4 },
    source: { ...TEXT_ZONE_SPECS.source, y: 1120, height: 210, maxLines: 4 },
    cta: { ...TEXT_ZONE_SPECS.cta, maxLines: 3 },
  },
};

/** Профиль зон v3/v4: quote_card/quote_micro → quote_card, остальные — main. */
export function compositionZoneProfileV3(type: CompositionType): 'quote_card' | 'main' {
  return type === 'quote_card' ? 'quote_card' : 'main';
}

export function textZoneSpecsFor(
  version: DesignCodeVersion = DESIGN_CODE_VERSION,
  compositionType?: CompositionType,
): Partial<Record<CompositionSlotRole, TextZoneSpec>> {
  if (version === DESIGN_CODE_V4_VERSION) {
    if (!compositionType) return {};
    return TEXT_ZONE_SPECS_V4[compositionZoneProfileV3(compositionType)];
  }
  if (version === DESIGN_CODE_V3_VERSION) {
    if (!compositionType) return {};
    return TEXT_ZONE_SPECS_V3[compositionZoneProfileV3(compositionType)];
  }
  return version === DESIGN_CODE_V2_VERSION
    ? TEXT_ZONE_SPECS_V2
    : (TEXT_ZONE_SPECS as Record<CompositionSlotRole, TextZoneSpec>);
}

/**
 * Зона роли для версии дизайн-кода; undefined — роль недоступна в версии/типе
 * (v1: list; v3: quote/list в main-профиле; v3 без composition_type — ошибка).
 */
export function getTextZoneSpec(
  role: CompositionSlotRole,
  version: DesignCodeVersion = DESIGN_CODE_VERSION,
  compositionType?: CompositionType,
): TextZoneSpec | undefined {
  if (version === DESIGN_CODE_V4_VERSION) {
    if (!compositionType) return undefined;
    return TEXT_ZONE_SPECS_V4[compositionZoneProfileV3(compositionType)][role];
  }
  if (version === DESIGN_CODE_V3_VERSION) {
    if (!compositionType) return undefined;
    return TEXT_ZONE_SPECS_V3[compositionZoneProfileV3(compositionType)][role];
  }
  if (version === DESIGN_CODE_V2_VERSION) return TEXT_ZONE_SPECS_V2[role];
  if (role === 'list') return undefined;
  return TEXT_ZONE_SPECS[role];
}

export interface TransitionDurationRange {
  minSec: number;
  maxSec: number;
}

/** Допустимые переходы и длительности (TZ §2.1). */
export const TRANSITION_DURATION_RANGES: Record<CompositionTransition, TransitionDurationRange> = {
  cut: { minSec: 0, maxSec: 0 },
  fade: { minSec: 0.2, maxSec: 0.5 },
  slide: { minSec: 0.25, maxSec: 0.5 },
  wipe: { minSec: 0.25, maxSec: 0.5 },
  zoom: { minSec: 0.4, maxSec: 0.8 },
};

/**
 * Шрифты с полной кириллицей, включённые в образ worker. Проектные шрифты
 * добавляются в этот allowlist только вместе с изменением дизайн-кода/образа.
 */
export const ALLOWED_FONT_FAMILIES = ['DejaVu Sans', 'Liberation Sans'] as const;
export type AllowedFontFamily = (typeof ALLOWED_FONT_FAMILIES)[number];

/** Параметры подложки/скрима для текста на фото/видео. */
export interface PlateSpec {
  color: string;
  opacity: number;
}

export const DESIGN_CODE_V1 = {
  version: DESIGN_CODE_V1_VERSION,
  canvas: CANVAS,
  safeZones: SAFE_ZONES,
  contentArea: CONTENT_AREA,
  gridPx: 8,
  platePaddingPx: 24,
  zoneGapPx: 40,
  maxFontsPerVideo: 2,
  minScenes: 3,
  maxScenes: 6,
  maxDurationSec: 30,
  minFontPx: 42,
  contrastMin: 4.5,
  fonts: ALLOWED_FONT_FAMILIES,
  paletteMinColors: 2,
  paletteMaxColors: 3,
  plate: { color: '#000000', opacity: 0.72 } as PlateSpec,
  textZones: TEXT_ZONE_SPECS,
  transitions: TRANSITION_DURATION_RANGES,
  /** Лёгкий Ken Burns: масштаб 1.0..1.06 (как zoom-переход), сдвиг до ±0.05 кадра. */
  kenBurns: { minScale: 1, maxScale: 1.06, maxPan: 0.05 },
} as const;

/** F-09/F-12: один design-code.v2 для новых quote_card v6; базовые параметры — как v1. */
export const DESIGN_CODE_V2 = {
  ...DESIGN_CODE_V1,
  version: DESIGN_CODE_V2_VERSION,
  textZones: TEXT_ZONE_SPECS_V2,
  list: LIST_SPEC,
} as const;

/** F-18/B2+H2: design-code.v3 — аддитивная версия; зоны зависят от профиля типа. */
export const DESIGN_CODE_V3 = {
  ...DESIGN_CODE_V1,
  version: DESIGN_CODE_V3_VERSION,
  textZones: TEXT_ZONE_SPECS_V3,
  list: LIST_SPEC,
} as const;

/** F-18 residual: design-code.v4 — аддитивная версия с выровненной геометрией зон. */
export const DESIGN_CODE_V4 = {
  ...DESIGN_CODE_V1,
  version: DESIGN_CODE_V4_VERSION,
  textZones: TEXT_ZONE_SPECS_V4,
  list: LIST_SPEC,
} as const;

/** Объект дизайн-кода по версии (для валидации/рендера). */
export function designCodeFor(
  version: DesignCodeVersion = DESIGN_CODE_VERSION,
): typeof DESIGN_CODE_V1 | typeof DESIGN_CODE_V2 | typeof DESIGN_CODE_V3 | typeof DESIGN_CODE_V4 {
  if (version === DESIGN_CODE_V4_VERSION) return DESIGN_CODE_V4;
  if (version === DESIGN_CODE_V3_VERSION) return DESIGN_CODE_V3;
  return version === DESIGN_CODE_V2_VERSION ? DESIGN_CODE_V2 : DESIGN_CODE_V1;
}

// ---------------------------------------------------------------- роли/медиа по типам

/** Допустимые роли слотов по типам композиций (TZ §2.3, §3.6). */
export const COMPOSITION_ROLE_ALLOWLIST: Record<CompositionType, readonly CompositionSlotRole[]> = {
  photo_slideshow: ['hook', 'main', 'caption', 'cta'],
  meme_caption: ['hook', 'main', 'caption', 'cta'],
  author_intro_memes: ['hook', 'main', 'caption', 'source', 'cta'],
  quote_card: ['hook', 'main', 'quote', 'caption', 'source', 'cta'],
};

/**
 * Роли v2: list-роль только для quote_card v6 (TZ §2.1.1); остальные типы
 * остаются на v1. Новые list-шаблоны используют design-code.v2.
 */
export const COMPOSITION_ROLE_ALLOWLIST_V2: Record<CompositionType, readonly CompositionSlotRole[]> = {
  ...COMPOSITION_ROLE_ALLOWLIST,
  quote_card: ['hook', 'main', 'quote', 'list', 'caption', 'source', 'cta'],
};

export function compositionRoleAllowlistFor(
  type: CompositionType,
  version: DesignCodeVersion = DESIGN_CODE_VERSION,
): readonly CompositionSlotRole[] {
  return version === DESIGN_CODE_V2_VERSION ||
    version === DESIGN_CODE_V3_VERSION ||
    version === DESIGN_CODE_V4_VERSION
    ? COMPOSITION_ROLE_ALLOWLIST_V2[type]
    : COMPOSITION_ROLE_ALLOWLIST[type];
}

export interface CompositionTypeMediaRule {
  allowedKinds: readonly TemplateMediaKind[];
  minUniqueAssets: number;
  maxUniqueAssets: number;
  requiresAuthorVideo: boolean;
  requiresMeme: boolean;
}

/** Правила медиа по типам (TZ §3.2–§3.5, §4.2). */
export const COMPOSITION_TYPE_MEDIA_RULES: Record<CompositionType, CompositionTypeMediaRule> = {
  photo_slideshow: {
    allowedKinds: ['photo'],
    minUniqueAssets: 3,
    maxUniqueAssets: 7,
    requiresAuthorVideo: false,
    requiresMeme: false,
  },
  meme_caption: {
    allowedKinds: ['meme'],
    minUniqueAssets: 1,
    maxUniqueAssets: 3,
    requiresAuthorVideo: false,
    requiresMeme: false,
  },
  author_intro_memes: {
    allowedKinds: ['author_video', 'meme'],
    minUniqueAssets: 2,
    maxUniqueAssets: 20,
    requiresAuthorVideo: true,
    requiresMeme: true,
  },
  quote_card: {
    allowedKinds: ['photo'],
    minUniqueAssets: 0,
    maxUniqueAssets: 7,
    requiresAuthorVideo: false,
    requiresMeme: false,
  },
};

/**
 * Маппинг старого category на composition_type (TZ §3.6, Q-S35-1=B).
 * `listicle`/`myth_fact`/`before_after`/`news`/`tutorial` в S3.5 не
 * реализуются и для новых версий не допускаются (архивируются).
 */
export const CATEGORY_TO_COMPOSITION_TYPE: Record<string, CompositionType> = {
  quote: 'quote_card',
  quote_micro: 'quote_card',
  meme: 'meme_caption',
  author_face: 'author_intro_memes',
  photo_slideshow: 'photo_slideshow',
};

/** Старые style, которые тоже однозначно переводятся в один из 4 типов. */
export const STYLE_TO_COMPOSITION_TYPE: Record<string, CompositionType> = {
  quote: 'quote_card',
  quote_card: 'quote_card',
  quote_micro: 'quote_card',
  meme: 'meme_caption',
  author_face: 'author_intro_memes',
  photo_slideshow: 'photo_slideshow',
};

/** Категории/стили legacy, которые в Sprint 3.5 не реализуются и архивируются. */
export const ARCHIVED_LEGACY_CATEGORIES = ['listicle', 'listicle_3', 'myth_fact', 'before_after', 'news', 'tutorial'] as const;

export function compositionTypeForCategory(category: string): CompositionType | null {
  return CATEGORY_TO_COMPOSITION_TYPE[category] ?? null;
}

/**
 * Маппинг legacy (Q-S35-1=B): сначала category, затем style. Для `quote`/`quote_micro`
 * старая категория `quote` и style `quote_micro` дают `quote_card`.
 * `listicle*`/`myth_fact`/`before_after`/`news`/`tutorial` → null (архив).
 */
export function compositionTypeForLegacy(category: string, style?: string | null): CompositionType | null {
  const byCategory = CATEGORY_TO_COMPOSITION_TYPE[category];
  if (byCategory) return byCategory;
  if (style) return STYLE_TO_COMPOSITION_TYPE[style] ?? null;
  return null;
}

export function isCompositionType(value: unknown): value is CompositionType {
  return typeof value === 'string' && (COMPOSITION_TYPES as readonly string[]).includes(value);
}

export function isTemplateMediaKind(value: unknown): value is TemplateMediaKind {
  return typeof value === 'string' && (TEMPLATE_MEDIA_KINDS as readonly string[]).includes(value);
}

export function isTemplateMediaStatus(value: unknown): value is TemplateMediaStatus {
  return typeof value === 'string' && (TEMPLATE_MEDIA_STATUSES as readonly string[]).includes(value);
}

// ---------------------------------------------------------------- конфиг композиции

export interface CompositionMediaRef {
  asset_id: string;
  checksum: string;
  order: number;
  in_sec?: number;
  out_sec?: number;
  /** В S3.5 звук фиксированных медиа всегда выключен. */
  mute: true;
  fit: 'cover' | 'contain';
  position: 'center' | 'top' | 'bottom';
}

export interface CompositionTextSlot {
  slot_id: string;
  role: CompositionSlotRole;
  max_lines?: number;
}

export type CompositionBackground =
  | { type: 'color'; color: string }
  | { type: 'media' };

export interface CompositionKenBurns {
  scale_from: number;
  scale_to: number;
  pan_x?: number;
  pan_y?: number;
}

export interface CompositionScene {
  ordinal: number;
  duration_sec: number;
  transition: CompositionTransition;
  transition_duration_sec: number;
  background: CompositionBackground;
  media: CompositionMediaRef[];
  text: CompositionTextSlot[];
  ken_burns?: CompositionKenBurns;
}

export interface TemplateComposition {
  timing_source: 'template';
  scenes: CompositionScene[];
}

export const KEN_BURNS_LIMITS = DESIGN_CODE_V1.kenBurns;

// ---------------------------------------------------------------- цвет и контраст

const HEX_COLOR_RE = /^#[0-9a-fA-F]{6}$/;

export function isValidHexColor(value: unknown): value is string {
  return typeof value === 'string' && HEX_COLOR_RE.test(value);
}

function hexToRgb(hex: string): [number, number, number] {
  const normalized = hex.startsWith('#') ? hex.slice(1) : hex;
  return [
    Number.parseInt(normalized.slice(0, 2), 16),
    Number.parseInt(normalized.slice(2, 4), 16),
    Number.parseInt(normalized.slice(4, 6), 16),
  ];
}

function channelToLinear(value: number): number {
  const s = value / 255;
  return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
}

/** Относительная яркость sRGB (WCAG 2.x). */
export function relativeLuminance(hex: string): number {
  const [r, g, b] = hexToRgb(hex);
  return 0.2126 * channelToLinear(r) + 0.7152 * channelToLinear(g) + 0.0722 * channelToLinear(b);
}

/** Контраст двух цветов (WCAG, 1..21). */
export function contrastRatio(foregroundHex: string, backgroundHex: string): number {
  const a = relativeLuminance(foregroundHex);
  const b = relativeLuminance(backgroundHex);
  const lighter = Math.max(a, b);
  const darker = Math.min(a, b);
  return (lighter + 0.05) / (darker + 0.05);
}

/** Наложение полупрозрачного слоя (подложки/скрима) на фон. */
export function blendColor(overlayHex: string, opacity: number, baseHex: string): string {
  const clamp = Math.max(0, Math.min(1, opacity));
  const [or, og, ob] = hexToRgb(overlayHex);
  const [br, bg, bb] = hexToRgb(baseHex);
  const mix = (o: number, b: number): number => Math.round(o * clamp + b * (1 - clamp));
  const toHex = (v: number): string => v.toString(16).padStart(2, '0');
  return `#${toHex(mix(or, br))}${toHex(mix(og, bg))}${toHex(mix(ob, bb))}`;
}

/**
 * Детерминированный выбор цвета основного текста для сплошного фона:
 * цвет палитры с максимальным контрастом к фону; если ни один не даёт
 * контраст ≥4.5:1 — null (TEMPLATE_INVALID).
 */
export function resolveTextColor(backgroundHex: string, palette: readonly string[]): string | null {
  if (!isValidHexColor(backgroundHex)) return null;
  let best: string | null = null;
  let bestRatio = -1;
  for (const candidate of palette) {
    if (!isValidHexColor(candidate)) continue;
    const ratio = contrastRatio(candidate, backgroundHex);
    if (ratio > bestRatio) {
      best = candidate;
      bestRatio = ratio;
    }
  }
  return best !== null && bestRatio >= DESIGN_CODE_V1.contrastMin ? best : null;
}

/** Худший случай контраста белого текста на подложке (фон — белый). */
export function plateWorstCaseContrast(textColor = '#ffffff', plate: PlateSpec = DESIGN_CODE_V1.plate): number {
  return contrastRatio(textColor, blendColor(plate.color, plate.opacity, '#ffffff'));
}

/** Для фото/видео-фона текст допускается только на подложке/скриме ≥4.5:1. */
export function isPlateContrastSufficient(plate: PlateSpec = DESIGN_CODE_V1.plate): boolean {
  return plateWorstCaseContrast('#ffffff', plate) >= DESIGN_CODE_V1.contrastMin;
}

/** Цвет подложки в худшем случае (самый светлый фон под чёрной подложкой). */
export function plateWorstCaseBackground(plate: PlateSpec = DESIGN_CODE_V1.plate): string {
  return blendColor(plate.color, plate.opacity, '#ffffff');
}

/**
 * Детерминированный цвет текста на подложке/скриме: цвет палитры с максимальным
 * контрастом к худшему случаю подложки. null — если подложка/палитра не дают ≥4.5:1.
 */
export function resolveMediaTextColor(
  palette: readonly string[],
  plate: PlateSpec = DESIGN_CODE_V1.plate,
): string | null {
  if (!isPlateContrastSufficient(plate)) return null;
  return resolveTextColor(plateWorstCaseBackground(plate), palette);
}

// ---------------------------------------------------------------- шрифты и метрики

/**
 * Устаревшие усреднённые коэффициенты оставлены только для обратной совместимости
 * экспорта. Расчёт ширины (`measureTextWidthPx`) их НЕ использует: он идёт по
 * реальным advance-таблицам закреплённых шрифтов (`font-advance.ts`).
 * D-12: прежние приближённые метрики занижали кириллицу (~892 px против
 * фактических ~1018 px для строки при 72 px) и пропускали выход за кадр.
 */
export interface FontMetricProfile {
  family: string;
  widthFactor: number;
  boldFactor: number;
}

export const FONT_METRICS: Record<string, FontMetricProfile> = {
  'DejaVu Sans': { family: 'DejaVu Sans', widthFactor: 1, boldFactor: 1.05 },
  'Liberation Sans': { family: 'Liberation Sans', widthFactor: 0.94, boldFactor: 1.06 },
};

/** Консервативный запас к сумме реальных advance-ширин (округления/хинтинг/кернинг). */
export const TEXT_WIDTH_SAFETY_FACTOR = 1.03;

type ParsedAdvanceTable = { regular: number[]; bold: number[] };

function parseAdvanceTable(encoded: string): number[] {
  return encoded.split(',').map((value) => Number(value));
}

const PARSED_FONT_TABLES: Record<string, ParsedAdvanceTable> = Object.fromEntries(
  Object.entries(FONT_ADVANCE_TABLES).map(([family, table]) => [
    family,
    { regular: parseAdvanceTable(table.regular), bold: parseAdvanceTable(table.bold) },
  ]),
);

/** 1/1000 em; для символа вне таблицы — консервативный 1 em. */
function glyphAdvanceUnits(char: string, family: string, bold: boolean): number {
  if (char === '\t') return 500;
  const codePoint = char.codePointAt(0) ?? 0;
  const table = PARSED_FONT_TABLES[family] ?? PARSED_FONT_TABLES['DejaVu Sans'];
  if (!table) return 1000;
  const advances = bold ? table.bold : table.regular;
  let offset = 0;
  for (const [from, to] of FONT_ADVANCE_RANGES) {
    const count = to - from + 1;
    if (codePoint >= from && codePoint <= to) {
      return advances[offset + (codePoint - from)] ?? 1000;
    }
    offset += count;
  }
  return 1000;
}

export function isAllowedFont(fontFamily: string): boolean {
  return (ALLOWED_FONT_FAMILIES as readonly string[]).includes(fontFamily);
}

/**
 * Диапазоны символов, для которых в allowlist-шрифтах гарантированы глифы:
 * printable ASCII, Latin-1, кириллица, типографская пунктуация, №, ₽, ™.
 */
const SUPPORTED_GLYPH_RANGES: ReadonlyArray<readonly [number, number]> = [
  [0x20, 0x7e],
  [0x00a0, 0x00ff],
  [0x0400, 0x04ff],
  [0x2010, 0x2027],
  [0x2030, 0x203a],
  [0x2116, 0x2116],
  [0x2122, 0x2122],
  [0x20bd, 0x20bd],
];

/** Символы без глифа в разрешённых шрифтах (TEMPLATE_INVALID). */
export function findUnsupportedGlyphs(text: string): string[] {
  const unsupported = new Set<string>();
  for (const char of text) {
    if (char === '\n' || char === '\r' || char === '\t') continue;
    const codePoint = char.codePointAt(0) ?? 0;
    const supported = SUPPORTED_GLYPH_RANGES.some(([from, to]) => codePoint >= from && codePoint <= to);
    if (!supported) unsupported.add(char);
  }
  return [...unsupported];
}

export interface TextMeasureOptions {
  fontFamily: string;
  fontSizePx: number;
  fontWeight?: number;
}

/**
 * Ширина строки в px по реальным advance-ширинам закреплённых шрифтов
 * (DejaVu Sans / Liberation Sans, regular/bold) с консервативным запасом
 * TEXT_WIDTH_SAFETY_FACTOR. Это единый расчёт для backend-валидации и Remotion;
 * при несовпадении фактической ширины (D-12) строки переносятся/уменьшаются, а
 * не выходят за контрактную область.
 */
export function measureTextWidthPx(text: string, options: TextMeasureOptions): number {
  const family = PARSED_FONT_TABLES[options.fontFamily] ? options.fontFamily : 'DejaVu Sans';
  const weight = options.fontWeight ?? 700;
  const bold = weight >= 600;
  let units = 0;
  for (const char of text) {
    if (char === '\n' || char === '\r') continue;
    units += glyphAdvanceUnits(char, family, bold);
  }
  const raw = (units * options.fontSizePx) / 1000;
  return Math.ceil(raw * TEXT_WIDTH_SAFETY_FACTOR * 100) / 100;
}

function normalizeLayoutText(text: string): string {
  return text.replace(/\r\n?/g, '\n').trim();
}

function breakLongWord(
  word: string,
  maxWidthPx: number,
  sizePx: number,
  fontWeight: number,
  fontFamily: string,
): string[] {
  const chunks: string[] = [];
  let current = '';
  for (const char of word) {
    const candidate = current + char;
    if (current.length > 0 && measureTextWidthPx(candidate, { fontFamily, fontSizePx: sizePx, fontWeight }) > maxWidthPx) {
      chunks.push(current);
      current = char;
    } else {
      current = candidate;
    }
  }
  if (current.length > 0) chunks.push(current);
  return chunks;
}

/** Перенос по пиксельной ширине: слова, длинные слова — по символам, кириллица/ё сохраняются. */
export function wrapTextByPixels(
  text: string,
  maxWidthPx: number,
  options: TextMeasureOptions,
): string[] {
  const fontWeight = options.fontWeight ?? 700;
  const normalized = normalizeLayoutText(text);
  if (normalized.length === 0) return [];
  const lines: string[] = [];
  for (const paragraph of normalized.split('\n')) {
    if (paragraph.trim().length === 0) {
      lines.push('');
      continue;
    }
    const words = paragraph.split(/\s+/).filter((word) => word.length > 0);
    let current = '';
    for (const word of words) {
      const candidate = current.length > 0 ? `${current} ${word}` : word;
      if (measureTextWidthPx(candidate, { ...options, fontWeight }) <= maxWidthPx) {
        current = candidate;
        continue;
      }
      if (current.length > 0) {
        lines.push(current);
        current = '';
      }
      if (measureTextWidthPx(word, { ...options, fontWeight }) <= maxWidthPx) {
        current = word;
      } else {
        const chunks = breakLongWord(word, maxWidthPx, options.fontSizePx, fontWeight, options.fontFamily);
        for (let i = 0; i < chunks.length; i += 1) {
          if (i === chunks.length - 1) current = chunks[i]!;
          else lines.push(chunks[i]!);
        }
      }
    }
    if (current.length > 0) lines.push(current);
  }
  return lines;
}

export interface TextLayoutOptions {
  text: string;
  role: CompositionSlotRole;
  fontFamily: string;
  /** По умолчанию — вес роли из дизайн-кода. */
  fontWeight?: number;
  /** Не больше maxLines роли; по умолчанию maxLines роли. */
  maxLines?: number;
  /** Текст на подложке/скриме (фото/видео-фон) — внутренний отступ 24 px. */
  plate?: boolean;
  /** Версия дизайн-кода; по умолчанию v1 (существующие шаблоны/другие типы). */
  designCodeVersion?: DesignCodeVersion;
  /** F-18: тип композиции нужен резолверу зон design-code.v3. */
  compositionType?: CompositionType;
}

export interface TextLayoutResult {
  role: CompositionSlotRole;
  designCodeVersion: DesignCodeVersion;
  fontFamily: string;
  fontWeight: number;
  fontSizePx: number;
  lineHeight: number;
  maxLines: number;
  maxWidthPx: number;
  lines: string[];
  blockHeightPx: number;
  fits: boolean;
  overflow: boolean;
  unsupportedGlyphs: string[];
  /** Роль list: элементы с автоматической нумерацией и висячим отступом (>= 48 px). */
  list?: {
    items: Array<{ marker: string; lines: string[] }>;
    hangingIndentPx: number;
  };
}

/**
 * Разбор list-слота: строки — пункты списка; пустые строки игнорируются,
 * ведущая нумерация/маркер снимаются (нумерация 1.–5. ставится автоматически),
 * вложенный список (строка с отступом/продолжение) — ошибка раскладки.
 */
function parseListItems(text: string): { items: string[]; nested: boolean } {
  const items: string[] = [];
  let nested = false;
  for (const rawLine of text.split('\n')) {
    if (rawLine.trim().length === 0) continue;
    if (/^\s+/.test(rawLine) && items.length > 0) nested = true;
    const line = rawLine
      .trim()
      .replace(/^(?:\d+[.)]|[-–—•*])\s+/, '')
      .trim();
    if (line.length > 0) items.push(line);
  }
  return { items, nested };
}

/**
 * Раскладка слота: автоуменьшение шагом 4 px от максимума роли до нижнего
 * предела; проверяются maxLines и высота зоны. Если даже на нижнем пределе не
 * помещается — `fits=false`/`overflow=true` (TEXT_OVERFLOW), без обрезки.
 * Для роли `list` (только design-code.v2) — нумерация 1.–5., до 5 пунктов,
 * висячий отступ не меньше 48 px (фактически ширина маркера с пробелом), без
 * вложенных списков. Версия дизайн-кода определяет зоны/шкалу/лимиты; v1 по умолчанию.
 */
export function layoutText(options: TextLayoutOptions): TextLayoutResult {
  const version = options.designCodeVersion ?? DESIGN_CODE_VERSION;
  const zone = getTextZoneSpec(options.role, version, options.compositionType);
  if (!zone) {
    throw new Error(`Роль ${options.role} недоступна в ${version}`);
  }
  const fontFamily = isAllowedFont(options.fontFamily) ? options.fontFamily : options.fontFamily;
  const fontWeight = options.fontWeight ?? zone.fontWeight;
  const maxLines = Math.max(1, Math.min(zone.maxLines, options.maxLines ?? zone.maxLines));
  const plate = options.plate === true;
  const maxWidthPx = zone.width - (plate ? 2 * DESIGN_CODE_V1.platePaddingPx : 0);
  const unsupportedGlyphs = findUnsupportedGlyphs(options.text);
  const text = normalizeLayoutText(options.text);
  if (text.length === 0) {
    return {
      role: options.role,
      designCodeVersion: version,
      fontFamily,
      fontWeight,
      fontSizePx: zone.fontSizeMaxPx,
      lineHeight: zone.lineHeight,
      maxLines,
      maxWidthPx,
      lines: [],
      blockHeightPx: 0,
      fits: true,
      overflow: false,
      unsupportedGlyphs,
    };
  }
  const sizes: number[] = [];
  for (let size = zone.fontSizeMaxPx; size >= zone.fontSizeLowerBoundPx; size -= 4) sizes.push(size);
  if (sizes[sizes.length - 1] !== zone.fontSizeLowerBoundPx) sizes.push(zone.fontSizeLowerBoundPx);
  let lastResult: TextLayoutResult | null = null;
  for (const size of sizes) {
    let lines: string[];
    let list: TextLayoutResult['list'];
    let listNested = false;
    let lineWidthsFit: boolean;
    if (options.role === 'list') {
      const parsed = parseListItems(text);
      listNested = parsed.nested;
      // Висячий отступ = ширина маркера с пробелом, но не меньше 48 px: «1. » при
      // 48–64 px шире 48 px, и фиксированная колонка 48 px сдвигала текст/переразбивала
      // строки относительно манифеста (S35-27).
      const hangingIndentPx = listHangingIndentPx({ fontFamily, fontWeight, fontSizePx: size });
      const itemWidth = maxWidthPx - hangingIndentPx;
      const items = parsed.items.slice(0, LIST_SPEC.maxItems + 1).map((item, index) => ({
        marker: `${index + 1}.`,
        lines: wrapTextByPixels(item, itemWidth, { fontFamily, fontSizePx: size, fontWeight }),
      }));
      lines = [];
      for (const item of items) {
        item.lines.forEach((line, lineIndex) => {
          lines.push(lineIndex === 0 ? `${item.marker} ${line}` : line);
        });
      }
      list = { items, hangingIndentPx };
      lineWidthsFit = lines.every(
        (line) => measureTextWidthPx(line, { fontFamily, fontSizePx: size, fontWeight }) <= maxWidthPx + 0.001,
      );
      // Продолжения строк list рендерятся с висячим отступом: ширина текста
      // проверяется по itemWidth (отступ уходит под номер и пробел).
      for (const item of items) {
        for (const line of item.lines) {
          if (measureTextWidthPx(line, { fontFamily, fontSizePx: size, fontWeight }) > itemWidth + 0.001) {
            lineWidthsFit = false;
          }
        }
      }
      const totalItems = parsed.items.length;
      const listFits = !listNested && totalItems >= 1 && totalItems <= LIST_SPEC.maxItems;
      const blockHeightPx = Math.round(lines.length * size * zone.lineHeight * 100) / 100;
      const fits =
        unsupportedGlyphs.length === 0 &&
        lineWidthsFit &&
        listFits &&
        lines.length <= maxLines &&
        blockHeightPx <= zone.height + 0.001;
      const result: TextLayoutResult = {
        role: options.role,
        designCodeVersion: version,
        fontFamily,
        fontWeight,
        fontSizePx: size,
        lineHeight: zone.lineHeight,
        maxLines,
        maxWidthPx,
        lines,
        blockHeightPx,
        fits,
        overflow: !fits,
        unsupportedGlyphs,
        list,
      };
      if (fits) return result;
      lastResult = result;
      continue;
    }
    lines = wrapTextByPixels(text, maxWidthPx, {
      fontFamily,
      fontSizePx: size,
      fontWeight,
    });
    lineWidthsFit = lines.every(
      (line) =>
        measureTextWidthPx(line, { fontFamily, fontSizePx: size, fontWeight }) <= maxWidthPx + 0.001,
    );
    const blockHeightPx = Math.round(lines.length * size * zone.lineHeight * 100) / 100;
    const fits =
      unsupportedGlyphs.length === 0 &&
      lineWidthsFit &&
      lines.length <= maxLines &&
      blockHeightPx <= zone.height + 0.001;
    const result: TextLayoutResult = {
      role: options.role,
      designCodeVersion: version,
      fontFamily,
      fontWeight,
      fontSizePx: size,
      lineHeight: zone.lineHeight,
      maxLines,
      maxWidthPx,
      lines,
      blockHeightPx,
      fits,
      overflow: !fits,
      unsupportedGlyphs,
    };
    if (fits) return result;
    lastResult = result;
  }
  return (
    lastResult ?? {
      role: options.role,
      designCodeVersion: version,
      fontFamily,
      fontWeight,
      fontSizePx: zone.fontSizeLowerBoundPx,
      lineHeight: zone.lineHeight,
      maxLines,
      maxWidthPx,
      lines: [],
      blockHeightPx: 0,
      fits: false,
      overflow: true,
      unsupportedGlyphs,
    }
  );
}

/** Допустима ли длительность перехода для выбранного типа перехода. */
export function isTransitionDurationValid(transition: CompositionTransition, durationSec: number): boolean {
  const range = TRANSITION_DURATION_RANGES[transition];
  if (!range) return false;
  if (transition === 'cut') return durationSec === 0;
  return Number.isFinite(durationSec) && durationSec >= range.minSec - 0.0001 && durationSec <= range.maxSec + 0.0001;
}
