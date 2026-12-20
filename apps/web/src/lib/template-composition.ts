import type {
  CompositionBackgroundInputDto,
  CompositionMediaInputDto,
  CompositionSceneInputDto,
  CompositionTextInputDto,
  TemplateSpecDto,
  TemplateSpecInputDto,
  TemplateMediaDto,
} from '@reels/api-client';
import {
  COMPOSITION_TRANSITIONS,
  COMPOSITION_TYPE_MEDIA_RULES,
  DESIGN_CODE_V1,
  DESIGN_CODE_VERSIONS,
  DESIGN_CODE_VERSION,
  KEN_BURNS_LIMITS,
  compositionRoleAllowlistFor,
  compositionTypeForLegacy,
  computePixelCap,
  getTextZoneSpec,
  isAllowedFont,
  isCompositionType,
  isDesignCodeVersion,
  isTransitionDurationValid,
  isValidHexColor,
  layoutText,
  resolveMediaTextColor,
  resolveTextColor,
  type CompositionSlotRole,
  type CompositionTransition,
  type CompositionType,
  type DesignCodeVersion,
  type TextZoneSpec,
} from '@reels/contracts';
import { templateMediaRightsConfirmed } from './media';

/**
 * Форма owner-редактора версии шаблона 4 типов (Sprint 3.5, Q-S35-3=A).
 * Минимальный контур: тип, сцены/переходы, текстовые слоты, фиксированные медиа,
 * палитра/шрифты. Без произвольной вёрстки. Все проверки — предварительные:
 * окончательную валидацию и сохранение выполняет API.
 */

export type TemplateStatusInput = TemplateSpecInputDto['status'];
export type TemplateCategoryInput = TemplateSpecInputDto['category'];
export type TemplateMediaKind = TemplateMediaDto['kind'];
type TemplateSpecSlotInputDto = TemplateSpecInputDto['slots'][number];
type CompositionKenBurnsInputDto = NonNullable<CompositionSceneInputDto['ken_burns']>;

export const DEFAULT_BACKGROUND_COLOR = '#111111';
export const DEFAULT_COLOR_PALETTE = ['#111111', '#ffffff', '#ffd166'];
export const DEFAULT_FONTS = ['DejaVu Sans'];
export const DEFAULT_TEXT_STYLE = 'bold';
export const DEFAULT_SOURCE = 'Reels Factory';

/** Старый category, который API сопоставляет с типом композиции (TZ §3.6). */
export const COMPOSITION_TO_CATEGORY: Record<CompositionType, TemplateCategoryInput> = {
  photo_slideshow: 'photo_slideshow',
  meme_caption: 'meme',
  author_intro_memes: 'author_face',
  quote_card: 'quote',
};

export interface TemplateFormIssue {
  code: string;
  message: string;
  scene_ordinal?: number;
  slot_id?: string;
  asset_id?: string;
}

export interface MediaRefForm {
  asset_id: string;
  checksum: string;
  in_sec: string;
  out_sec: string;
  fit: 'cover' | 'contain';
  position: 'center' | 'top' | 'bottom';
}

export interface TextRefForm {
  slot_id: string;
  role: CompositionSlotRole;
  max_lines: string;
}

export interface SceneForm {
  duration_sec: string;
  transition: CompositionTransition;
  transition_duration_sec: string;
  background_type: 'color' | 'media';
  background_color: string;
  media: MediaRefForm[];
  text: TextRefForm[];
  ken_burns_enabled: boolean;
  ken_burns_scale_from: string;
  ken_burns_scale_to: string;
  ken_burns_pan_x: string;
  ken_burns_pan_y: string;
}

export interface SlotForm {
  id: string;
  required: boolean;
  maxChars: string;
  description: string;
  /** Пример текста только для локальной проверки/превью; в API не уходит. */
  sampleText: string;
}

export interface TemplateVersionForm {
  title: string;
  description: string;
  visualStyle: string;
  textStyle: string;
  rights: string;
  source: string;
  status: TemplateStatusInput;
  tags: string;
  examples: string;
  logoSlot: string;
  authorVideoSlot: string;
  musicMood: string;
  compositionType: CompositionType;
  /** F-09/F-12: v1 для существующих/других типов, v2 — для quote_card v6. */
  designCodeVersion: DesignCodeVersion;
  colorPalette: string[];
  fonts: string[];
  slots: SlotForm[];
  scenes: SceneForm[];
}

export interface TemplateFormCheck {
  /** DTO для POST /v1/templates или /v1/templates/{id}/versions. */
  input: TemplateSpecInputDto;
  issues: TemplateFormIssue[];
  /** Предупреждения по примеру текста; сохранение они не блокируют. */
  warnings: TemplateFormIssue[];
  layouts: TemplateTextLayout[];
}

export interface TemplateTextLayout {
  sceneOrdinal: number;
  slotId: string;
  role: CompositionSlotRole;
  text: string;
  lines: string[];
  fontSizePx: number;
  lineHeight: number;
  maxLines: number;
  maxWidthPx: number;
  fits: boolean;
  unsupportedGlyphs: string[];
  plate: boolean;
  zone: TextZoneSpec;
}

// ---------------------------------------------------------------- метки/примеры

export function sampleTextForRole(role: CompositionSlotRole): string {
  switch (role) {
    case 'hook':
      return 'Проси помощи';
    case 'quote':
      return 'Поддержка рядом';
    case 'list':
      return 'Внимание к себе\nГраницы\nПросьба о помощи';
    case 'caption':
      return 'Подпись';
    case 'source':
      return 'Источник';
    case 'cta':
      return 'Напиши мне';
    default:
      return 'Короткая мысль';
  }
}

export function allowedRolesForType(
  type: CompositionType,
  version: DesignCodeVersion = DESIGN_CODE_VERSION,
): readonly CompositionSlotRole[] {
  return compositionRoleAllowlistFor(type, version);
}

export function allowedMediaKindsForType(type: CompositionType): readonly TemplateMediaKind[] {
  return COMPOSITION_TYPE_MEDIA_RULES[type].allowedKinds;
}

export function defaultTransitionDuration(transition: CompositionTransition): string {
  switch (transition) {
    case 'cut':
      return '0';
    case 'fade':
      return '0.3';
    case 'slide':
      return '0.3';
    case 'wipe':
      return '0.3';
    case 'zoom':
      return '0.5';
    default:
      return '0.3';
  }
}

// ---------------------------------------------------------------- фабрики форм

function makeTextRef(slotId: string, role: CompositionSlotRole, maxLines = ''): TextRefForm {
  return { slot_id: slotId, role, max_lines: maxLines };
}

function makeSlot(
  id: string,
  required: boolean,
  maxChars: number,
  description: string,
  role: CompositionSlotRole,
): SlotForm {
  return {
    id,
    required,
    maxChars: String(maxChars),
    description,
    sampleText: sampleTextForRole(role),
  };
}

export function emptySceneForm(text: TextRefForm[] = []): SceneForm {
  return {
    duration_sec: '5',
    transition: 'fade',
    transition_duration_sec: '0.3',
    background_type: 'color',
    background_color: DEFAULT_BACKGROUND_COLOR,
    media: [],
    text,
    ken_burns_enabled: false,
    ken_burns_scale_from: '1',
    ken_burns_scale_to: String(KEN_BURNS_LIMITS.maxScale),
    ken_burns_pan_x: '',
    ken_burns_pan_y: '',
  };
}

export function emptyMediaRefForm(assetId: string, checksum: string): MediaRefForm {
  return {
    asset_id: assetId,
    checksum,
    in_sec: '',
    out_sec: '',
    fit: 'cover',
    position: 'center',
  };
}

export function emptySlotForm(): SlotForm {
  return {
    id: '',
    required: false,
    // pixelCap — справочная worst-case оценка (F-05/B2), а не лимит: owner
    // может задать реалистичный maxChars больше неё; фактическую раскладку
    // проверит layoutText/TEXT_OVERFLOW на backend.
    maxChars: String(computePixelCap({ role: 'hook', fontFamily: 'DejaVu Sans' })),
    description: '',
    sampleText: '',
  };
}

interface CompositionPreset {
  slots: SlotForm[];
  scenes: SceneForm[];
}

/**
 * Пресеты сцен для 4 типов. Медиа не подставляются: owner выбирает активные
 * фиксированные ассеты в сценах. Пресет задаёт только структуру/роли/тайминги.
 */
export function presetForType(
  type: CompositionType,
  version: DesignCodeVersion = DESIGN_CODE_VERSION,
): CompositionPreset {
  if (type === 'quote_card' && version === 'design-code.v2') {
    // F-09/F-12: quote_card v6/design-code.v2 — 4 сцены (hook → quote →
    // source+caption B → CTA); статические бюджеты B2 30/120/80/80/60.
    return {
      slots: [
        makeSlot('hook_text', true, 30, 'Хук/заголовок', 'hook'),
        makeSlot('quote_text', true, 120, 'Основная цитата', 'quote'),
        makeSlot('source_note', false, 80, 'Автор или источник цитаты', 'source'),
        makeSlot('caption_text', false, 80, 'Подпись/пояснение (одна сцена с source)', 'caption'),
        makeSlot('cta', true, 60, 'Призыв к действию', 'cta'),
      ],
      scenes: [
        emptySceneForm([makeTextRef('hook_text', 'hook')]),
        emptySceneForm([makeTextRef('quote_text', 'quote')]),
        emptySceneForm([makeTextRef('source_note', 'source'), makeTextRef('caption_text', 'caption')]),
        emptySceneForm([makeTextRef('cta', 'cta')]),
      ],
    };
  }
  if (type === 'photo_slideshow') {
    return {
      slots: [
        makeSlot('hook_text', true, computePixelCap({ role: 'hook', fontFamily: 'DejaVu Sans', plate: true }), 'Хук на первом слайде', 'hook'),
        makeSlot('slide_text', true, computePixelCap({ role: 'main', fontFamily: 'DejaVu Sans', plate: true }), 'Текст основного слайда', 'main'),
        makeSlot('caption_text', false, computePixelCap({ role: 'caption', fontFamily: 'DejaVu Sans', plate: true }), 'Подпись к фото', 'caption'),
        makeSlot('cta', true, computePixelCap({ role: 'cta', fontFamily: 'DejaVu Sans' }), 'Призыв к действию', 'cta'),
      ],
      scenes: [
        { ...emptySceneForm([makeTextRef('hook_text', 'hook')]), background_type: 'media' },
        { ...emptySceneForm([makeTextRef('slide_text', 'main')]), background_type: 'media' },
        { ...emptySceneForm([makeTextRef('caption_text', 'caption')]), background_type: 'media' },
        emptySceneForm([makeTextRef('cta', 'cta')]),
      ],
    };
  }
  if (type === 'meme_caption') {
    return {
      slots: [
        makeSlot('hook_text', true, computePixelCap({ role: 'hook', fontFamily: 'DejaVu Sans', plate: true }), 'Верхняя подпись', 'hook'),
        makeSlot('meme_text', true, computePixelCap({ role: 'main', fontFamily: 'DejaVu Sans', plate: true }), 'Подпись мема', 'main'),
        makeSlot('cta', true, computePixelCap({ role: 'cta', fontFamily: 'DejaVu Sans' }), 'Призыв к действию', 'cta'),
      ],
      scenes: [
        { ...emptySceneForm([makeTextRef('hook_text', 'hook')]), background_type: 'media' },
        { ...emptySceneForm([makeTextRef('meme_text', 'main')]), background_type: 'media' },
        emptySceneForm([makeTextRef('cta', 'cta')]),
      ],
    };
  }
  if (type === 'author_intro_memes') {
    return {
      slots: [
        makeSlot('hook_text', true, computePixelCap({ role: 'hook', fontFamily: 'DejaVu Sans', plate: true }), 'Вводный текст', 'hook'),
        makeSlot('comment_text', true, computePixelCap({ role: 'main', fontFamily: 'DejaVu Sans', plate: true }), 'Комментарий к модулю', 'main'),
        makeSlot('caption_text', false, computePixelCap({ role: 'caption', fontFamily: 'DejaVu Sans', plate: true }), 'Подпись автора/источника', 'caption'),
        makeSlot('cta', true, computePixelCap({ role: 'cta', fontFamily: 'DejaVu Sans' }), 'Призыв к действию', 'cta'),
      ],
      scenes: [
        { ...emptySceneForm([makeTextRef('hook_text', 'hook')]), background_type: 'media' },
        { ...emptySceneForm([makeTextRef('comment_text', 'main')]), background_type: 'media' },
        { ...emptySceneForm([makeTextRef('caption_text', 'caption')]), background_type: 'media' },
        emptySceneForm([makeTextRef('cta', 'cta')]),
      ],
    };
  }
  // quote_card — цветной фон, photo опционально.
  return {
    slots: [
      makeSlot('hook_text', true, computePixelCap({ role: 'hook', fontFamily: 'DejaVu Sans' }), 'Хук/заголовок', 'hook'),
      makeSlot('quote_text', true, computePixelCap({ role: 'quote', fontFamily: 'DejaVu Sans' }), 'Основная цитата', 'quote'),
      makeSlot('source_note', false, computePixelCap({ role: 'source', fontFamily: 'DejaVu Sans' }), 'Автор или источник цитаты', 'source'),
      makeSlot('cta', true, computePixelCap({ role: 'cta', fontFamily: 'DejaVu Sans' }), 'Призыв к действию', 'cta'),
    ],
    scenes: [
      emptySceneForm([makeTextRef('hook_text', 'hook')]),
      emptySceneForm([makeTextRef('quote_text', 'quote')]),
      emptySceneForm([makeTextRef('source_note', 'source')]),
      emptySceneForm([makeTextRef('cta', 'cta')]),
    ],
  };
}

export function createEmptyTemplateForm(): TemplateVersionForm {
  const type: CompositionType = 'quote_card';
  const designCodeVersion: DesignCodeVersion = DESIGN_CODE_VERSION;
  const preset = presetForType(type, designCodeVersion);
  return {
    title: '',
    description: '',
    visualStyle: type,
    textStyle: DEFAULT_TEXT_STYLE,
    rights: 'own',
    source: DEFAULT_SOURCE,
    status: 'draft',
    tags: '',
    examples: '',
    logoSlot: '',
    authorVideoSlot: '',
    musicMood: '',
    compositionType: type,
    designCodeVersion,
    colorPalette: [...DEFAULT_COLOR_PALETTE],
    fonts: [...DEFAULT_FONTS],
    slots: preset.slots,
    scenes: preset.scenes,
  };
}

function splitList(value: string): string[] {
  return value
    .split(',')
    .map((item) => item.trim())
    .filter((item) => item.length > 0);
}

function formatList(values: string[]): string {
  return values.join(', ');
}

function sceneFormFromSpec(scene: CompositionSceneInputDto): SceneForm {
  const ken = scene.ken_burns;
  return {
    duration_sec: String(scene.duration_sec),
    transition: scene.transition,
    transition_duration_sec: String(scene.transition_duration_sec),
    background_type: scene.background.type,
    background_color:
      scene.background.type === 'color'
        ? (scene.background.color ?? DEFAULT_BACKGROUND_COLOR)
        : DEFAULT_BACKGROUND_COLOR,
    media: scene.media.map((ref) => ({
      asset_id: ref.asset_id,
      checksum: ref.checksum,
      in_sec: ref.in_sec === undefined ? '' : String(ref.in_sec),
      out_sec: ref.out_sec === undefined ? '' : String(ref.out_sec),
      fit: ref.fit,
      position: ref.position,
    })),
    text: scene.text.map((ref) => ({
      slot_id: ref.slot_id,
      role: ref.role,
      max_lines: ref.max_lines === undefined ? '' : String(ref.max_lines),
    })),
    ken_burns_enabled: ken !== undefined,
    ken_burns_scale_from: ken ? String(ken.scale_from) : '1',
    ken_burns_scale_to: ken ? String(ken.scale_to) : String(KEN_BURNS_LIMITS.maxScale),
    ken_burns_pan_x: ken?.pan_x === undefined ? '' : String(ken.pan_x),
    ken_burns_pan_y: ken?.pan_y === undefined ? '' : String(ken.pan_y),
  };
}

/**
 * Заполняет форму из сохранённой версии. Если у версии нет 4-типового
 * composition (legacy), берётся пресет выбранного/выводимого типа; legacy-слоты
 * автоматически не переносятся (owner настраивает текстовые слоты явно).
 */
export function templateFormFromSpec(spec: TemplateSpecDto): TemplateVersionForm {
  const type: CompositionType = isCompositionType(spec.composition_type)
    ? spec.composition_type
    : (compositionTypeForLegacy(spec.category, spec.visualStyle) ?? 'quote_card');
  const hasComposition = isCompositionType(spec.composition_type) && spec.composition !== undefined;
  const designCodeVersion: DesignCodeVersion = isDesignCodeVersion(spec.design_code_version)
    ? spec.design_code_version
    : DESIGN_CODE_VERSION;
  const preset = presetForType(type, designCodeVersion);

  let slots: SlotForm[];
  let scenes: SceneForm[];
  if (hasComposition && spec.composition) {
    const roleBySlot = new Map<string, CompositionSlotRole>();
    for (const scene of spec.composition.scenes) {
      for (const text of scene.text) {
        if (!roleBySlot.has(text.slot_id)) roleBySlot.set(text.slot_id, text.role);
      }
    }
    slots = spec.slots
      .filter((slot) => slot.kind === 'text')
      .map((slot) => ({
        id: slot.id,
        required: slot.required,
        maxChars:
          slot.maxChars === undefined || slot.maxChars === null
            ? String(
                computePixelCap({
                  role: roleBySlot.get(slot.id) ?? 'main',
                  fontFamily: spec.fonts[0] ?? 'DejaVu Sans',
                }),
              )
            : String(slot.maxChars),
        description: slot.description,
        sampleText: sampleTextForRole(roleBySlot.get(slot.id) ?? 'main'),
      }));
    scenes = spec.composition.scenes.map(sceneFormFromSpec);
  } else {
    slots = preset.slots;
    scenes = preset.scenes;
  }

  return {
    title: spec.title,
    description: spec.description,
    visualStyle: spec.visualStyle,
    textStyle: spec.textStyle,
    rights: spec.rights,
    source: spec.source,
    status: spec.status,
    tags: formatList(spec.tags),
    examples: formatList(spec.examples),
    logoSlot: spec.logoSlot ?? '',
    authorVideoSlot: spec.authorVideoSlot ?? '',
    musicMood: spec.musicMood ?? '',
    compositionType: type,
    designCodeVersion,
    colorPalette: [...spec.colorPalette],
    fonts: [...spec.fonts],
    slots,
    scenes,
  };
}

/**
 * Смена типа композиции пересоздаёт сцены/слоты по пресету: роли и число сцен
 * у типов различаются. Визуальный стиль, совпадавший с типом, обновляется.
 */
export function resetCompositionForType(
  form: TemplateVersionForm,
  type: CompositionType,
): TemplateVersionForm {
  const designCodeVersion: DesignCodeVersion =
    type === 'quote_card' ? form.designCodeVersion : DESIGN_CODE_VERSION;
  const preset = presetForType(type, designCodeVersion);
  return {
    ...form,
    designCodeVersion,
    compositionType: type,
    visualStyle: form.visualStyle === form.compositionType ? type : form.visualStyle,
    slots: preset.slots,
    scenes: preset.scenes,
  };
}

// ---------------------------------------------------------------- локальная проверка

function parseNumber(value: string): number {
  const trimmed = value.trim().replace(',', '.');
  if (trimmed.length === 0) return Number.NaN;
  return Number(trimmed);
}

function requireNumber(
  value: string,
  message: string,
  issues: TemplateFormIssue[],
  context: Partial<TemplateFormIssue> = {},
): number {
  const parsed = parseNumber(value);
  if (!Number.isFinite(parsed)) {
    issues.push({ code: 'TEMPLATE_INVALID', message, ...context });
  }
  return parsed;
}

function parseOptionalInt(
  value: string,
  message: string,
  issues: TemplateFormIssue[],
  context: Partial<TemplateFormIssue> = {},
): number | undefined {
  const trimmed = value.trim();
  if (trimmed.length === 0) return undefined;
  const parsed = Number(trimmed);
  if (!Number.isInteger(parsed)) {
    issues.push({ code: 'TEMPLATE_INVALID', message, ...context });
    return undefined;
  }
  return parsed;
}

function parseOptionalFloat(
  value: string,
  message: string,
  issues: TemplateFormIssue[],
  context: Partial<TemplateFormIssue> = {},
): number | undefined {
  const trimmed = value.trim();
  if (trimmed.length === 0) return undefined;
  const parsed = Number(trimmed.replace(',', '.'));
  if (!Number.isFinite(parsed)) {
    issues.push({ code: 'TEMPLATE_INVALID', message, ...context });
    return undefined;
  }
  return parsed;
}

function buildKenBurns(
  scene: SceneForm,
  ordinal: number,
  issues: TemplateFormIssue[],
): CompositionKenBurnsInputDto | undefined {
  if (!scene.ken_burns_enabled) return undefined;
  const context = { scene_ordinal: ordinal };
  const scaleFrom = requireNumber(
    scene.ken_burns_scale_from,
    `Сцена ${ordinal}: ken_burns.scale_from обязателен`,
    issues,
    context,
  );
  const scaleTo = requireNumber(
    scene.ken_burns_scale_to,
    `Сцена ${ordinal}: ken_burns.scale_to обязателен`,
    issues,
    context,
  );
  const panX = parseOptionalFloat(
    scene.ken_burns_pan_x,
    `Сцена ${ordinal}: ken_burns.pan_x должен быть числом`,
    issues,
    context,
  );
  const panY = parseOptionalFloat(
    scene.ken_burns_pan_y,
    `Сцена ${ordinal}: ken_burns.pan_y должен быть числом`,
    issues,
    context,
  );
  const result: CompositionKenBurnsInputDto = { scale_from: scaleFrom, scale_to: scaleTo };
  if (panX !== undefined) result.pan_x = panX;
  if (panY !== undefined) result.pan_y = panY;
  return result;
}

/**
 * Собирает TemplateSpecInputDto и собирает ошибки формата полей. Сами правила
 * design-code/композиции проверяются в checkTemplateForm().
 */
export function buildTemplateInput(
  form: TemplateVersionForm,
  issues: TemplateFormIssue[],
): TemplateSpecInputDto {
  const title = form.title.trim();
  const description = form.description.trim();
  const visualStyle = form.visualStyle.trim();
  const textStyle = form.textStyle.trim();
  const rights = form.rights.trim();
  const source = form.source.trim();

  if (title.length === 0 || title.length > 200) {
    issues.push({ code: 'TEMPLATE_INVALID', message: 'title: обязателен, до 200 символов' });
  }
  if (description.length === 0 || description.length > 4000) {
    issues.push({ code: 'TEMPLATE_INVALID', message: 'description: обязателен, до 4000 символов' });
  }
  if (visualStyle.length === 0 || visualStyle.length > 200) {
    issues.push({ code: 'TEMPLATE_INVALID', message: 'visualStyle: обязателен, до 200 символов' });
  }
  if (textStyle.length === 0 || textStyle.length > 200) {
    issues.push({ code: 'TEMPLATE_INVALID', message: 'textStyle: обязателен, до 200 символов' });
  }
  if (rights.length === 0 || rights.length > 100) {
    issues.push({ code: 'TEMPLATE_INVALID', message: 'rights: обязателен, до 100 символов' });
  }
  if (source.length === 0 || source.length > 500) {
    issues.push({ code: 'TEMPLATE_INVALID', message: 'source: обязателен, до 500 символов' });
  }
  if (form.logoSlot.trim().length > 100) {
    issues.push({ code: 'TEMPLATE_INVALID', message: 'logoSlot: до 100 символов' });
  }
  if (form.authorVideoSlot.trim().length > 100) {
    issues.push({ code: 'TEMPLATE_INVALID', message: 'authorVideoSlot: до 100 символов' });
  }
  if (form.musicMood.trim().length > 100) {
    issues.push({ code: 'TEMPLATE_INVALID', message: 'musicMood: до 100 символов' });
  }

  const tags = splitList(form.tags);
  if (tags.length > 30) issues.push({ code: 'TEMPLATE_INVALID', message: 'tags: не больше 30' });
  const examples = splitList(form.examples);
  if (examples.length > 20) {
    issues.push({ code: 'TEMPLATE_INVALID', message: 'examples: не больше 20' });
  }

  const colorPalette = form.colorPalette.map((color) => color.trim()).filter((color) => color.length > 0);
  if (colorPalette.length < DESIGN_CODE_V1.paletteMinColors || colorPalette.length > DESIGN_CODE_V1.paletteMaxColors) {
    issues.push({
      code: 'TEMPLATE_INVALID',
      message: `colorPalette: ${DESIGN_CODE_V1.paletteMinColors}–${DESIGN_CODE_V1.paletteMaxColors} цвета (2 основных + 1 акцент)`,
    });
  }
  for (const color of colorPalette) {
    if (!isValidHexColor(color)) {
      issues.push({ code: 'TEMPLATE_INVALID', message: `Некорректный цвет палитры: ${color}` });
    }
  }

  const fonts = form.fonts.map((font) => font.trim()).filter((font) => font.length > 0);
  if (fonts.length < 1 || fonts.length > DESIGN_CODE_V1.maxFontsPerVideo) {
    issues.push({
      code: 'TEMPLATE_INVALID',
      message: `fonts: 1–${DESIGN_CODE_V1.maxFontsPerVideo} шрифта`,
    });
  }
  for (const font of fonts) {
    if (!isAllowedFont(font)) {
      issues.push({
        code: 'TEMPLATE_INVALID',
        message: `Шрифт ${font} не входит в allowlist дизайн-кода`,
      });
    }
  }

  if (form.slots.length < 1) {
    issues.push({ code: 'TEMPLATE_INVALID', message: 'slots: нужен хотя бы один слот' });
  }
  if (form.slots.length > 30) {
    issues.push({ code: 'TEMPLATE_INVALID', message: 'slots: не больше 30' });
  }
  const seenSlotIds = new Set<string>();
  const slots: TemplateSpecSlotInputDto[] = form.slots.map((slot, index) => {
    const id = slot.id.trim();
    const slotDescription = slot.description.trim();
    const context = { slot_id: id };
    if (id.length === 0 || id.length > 100) {
      issues.push({
        code: 'TEMPLATE_INVALID',
        message: `slots/${index}/id: обязателен, до 100 символов`,
        ...context,
      });
    }
    if (id.length > 0 && seenSlotIds.has(id)) {
      issues.push({ code: 'TEMPLATE_INVALID', message: `slots/${index}/id: дубль ${id}`, ...context });
    }
    seenSlotIds.add(id);
    if (slotDescription.length === 0 || slotDescription.length > 500) {
      issues.push({
        code: 'TEMPLATE_INVALID',
        message: `description слота ${id || index + 1}: обязателен, до 500 символов`,
        ...context,
      });
    }
    const maxChars = Number(slot.maxChars);
    if (!Number.isInteger(maxChars) || maxChars < 1 || maxChars > 2000) {
      issues.push({
        code: 'TEMPLATE_INVALID',
        message: `Для текстового слота ${id || index + 1} укажите maxChars (целое 1–2000)`,
        ...context,
      });
    }
    return {
      id,
      kind: 'text',
      required: slot.required,
      maxChars,
      description: slotDescription,
    };
  });

  const scenes: CompositionSceneInputDto[] = form.scenes.map((scene, index) => {
    const ordinal = index + 1;
    const context = { scene_ordinal: ordinal };
    const duration = requireNumber(
      scene.duration_sec,
      `Сцена ${ordinal}: duration_sec должен быть числом`,
      issues,
      context,
    );
    const transitionDuration = requireNumber(
      scene.transition_duration_sec,
      `Сцена ${ordinal}: transition_duration_sec должен быть числом`,
      issues,
      context,
    );
    const background: CompositionBackgroundInputDto =
      scene.background_type === 'color'
        ? { type: 'color', color: scene.background_color.trim() }
        : { type: 'media' };

    const media: CompositionMediaInputDto[] = scene.media.map((ref, mediaIndex) => {
      const inSec = parseOptionalFloat(
        ref.in_sec,
        `Сцена ${ordinal}: media[${mediaIndex}].in_sec должен быть числом`,
        issues,
        context,
      );
      const outSec = parseOptionalFloat(
        ref.out_sec,
        `Сцена ${ordinal}: media[${mediaIndex}].out_sec должен быть числом`,
        issues,
        context,
      );
      return {
        asset_id: ref.asset_id,
        checksum: ref.checksum,
        order: mediaIndex + 1,
        ...(inSec !== undefined ? { in_sec: inSec } : {}),
        ...(outSec !== undefined ? { out_sec: outSec } : {}),
        mute: true,
        fit: ref.fit,
        position: ref.position,
      };
    });

    const text: CompositionTextInputDto[] = scene.text.map((ref) => {
      const maxLines = parseOptionalInt(
        ref.max_lines,
        `Сцена ${ordinal}, слот ${ref.slot_id}: max_lines должно быть целым числом`,
        issues,
        { scene_ordinal: ordinal, slot_id: ref.slot_id },
      );
      return {
        slot_id: ref.slot_id,
        role: ref.role,
        ...(maxLines !== undefined ? { max_lines: maxLines } : {}),
      };
    });

    const kenBurns = buildKenBurns(scene, ordinal, issues);
    return {
      ordinal,
      duration_sec: duration,
      transition: scene.transition,
      transition_duration_sec: transitionDuration,
      background,
      media,
      text,
      ...(kenBurns !== undefined ? { ken_burns: kenBurns } : {}),
    };
  });

  const totalDuration = Math.round(
    scenes.reduce(
      (sum, scene) => sum + (Number.isFinite(scene.duration_sec) ? scene.duration_sec : 0),
      0,
    ) * 1000,
  ) / 1000;

  const input: TemplateSpecInputDto = {
    title,
    description,
    category: COMPOSITION_TO_CATEGORY[form.compositionType],
    durationSec: totalDuration,
    sceneCount: scenes.length,
    slots,
    visualStyle,
    textStyle,
    colorPalette,
    fonts,
    rights,
    source,
    status: form.status,
    composition_type: form.compositionType,
    design_code_version: form.designCodeVersion,
    composition: {
      timing_source: 'template',
      scenes,
    },
  };
  if (tags.length > 0) input.tags = tags;
  if (examples.length > 0) input.examples = examples;
  if (form.logoSlot.trim().length > 0) input.logoSlot = form.logoSlot.trim();
  if (form.authorVideoSlot.trim().length > 0) input.authorVideoSlot = form.authorVideoSlot.trim();
  if (form.musicMood.trim().length > 0) input.musicMood = form.musicMood.trim();
  return input;
}

function validateComposition(
  input: TemplateSpecInputDto,
  media: TemplateMediaDto[],
  issues: TemplateFormIssue[],
): void {
  const type = input.composition_type;
  if (!isCompositionType(type)) {
    issues.push({
      code: 'COMPOSITION_UNSUPPORTED',
      message: `Неизвестный тип композиции: ${String(type)}`,
    });
    return;
  }
  const composition = input.composition;
  if (!composition) {
    issues.push({ code: 'TEMPLATE_INVALID', message: 'composition обязателен вместе с composition_type' });
    return;
  }
  const scenes = composition.scenes;

  const designCodeVersion: DesignCodeVersion = isDesignCodeVersion(input.design_code_version)
    ? input.design_code_version
    : DESIGN_CODE_VERSION;
  if (!isDesignCodeVersion(input.design_code_version)) {
    issues.push({
      code: 'COMPOSITION_UNSUPPORTED',
      message: `Неподдерживаемая версия дизайн-кода (нужно ${DESIGN_CODE_VERSIONS.join(' | ')})`,
    });
  } else if (designCodeVersion === 'design-code.v2' && type !== 'quote_card') {
    issues.push({
      code: 'COMPOSITION_UNSUPPORTED',
      message: 'design-code.v2 — только для quote_card',
    });
  }
  const mappedType = compositionTypeForLegacy(input.category, input.visualStyle);
  if (mappedType !== type) {
    issues.push({
      code: 'TEMPLATE_INVALID',
      message: `composition_type ${type} не согласован с category/style (${input.category}/${input.visualStyle})`,
    });
  }
  if (scenes.length < DESIGN_CODE_V1.minScenes || scenes.length > DESIGN_CODE_V1.maxScenes) {
    issues.push({
      code: 'TEMPLATE_INVALID',
      message: `composition.scenes: ${DESIGN_CODE_V1.minScenes}–${DESIGN_CODE_V1.maxScenes} сцен (сейчас ${scenes.length})`,
    });
  }
  if (scenes.length !== input.sceneCount) {
    issues.push({
      code: 'TEMPLATE_INVALID',
      message: `sceneCount=${input.sceneCount} не равен числу сцен конфига (${scenes.length})`,
    });
  }
  if (!Number.isInteger(input.durationSec) || input.durationSec < 1 || input.durationSec > DESIGN_CODE_V1.maxDurationSec) {
    issues.push({
      code: 'TEMPLATE_INVALID',
      message: `durationSec: целое 1–${DESIGN_CODE_V1.maxDurationSec} (сумма сцен сейчас ${input.durationSec})`,
    });
  }

  const allowedRoles = new Set<CompositionSlotRole>(allowedRolesForType(type, designCodeVersion));
  const allowedKinds = new Set<TemplateMediaKind>(allowedMediaKindsForType(type));
  const assets = new Map<string, TemplateMediaDto>();
  for (const asset of media) assets.set(asset.id, asset);
  const slotById = new Map<string, TemplateSpecSlotInputDto>();
  for (const slot of input.slots) slotById.set(slot.id, slot);

  const referencedSlots = new Set<string>();
  const uniqueAssetIds = new Set<string>();
  const foundKinds = new Set<TemplateMediaKind>();
  let totalDuration = 0;
  let hasCta = false;

  for (const [index, scene] of scenes.entries()) {
    const ordinal = scene.ordinal;
    const context = { scene_ordinal: ordinal };
    if (scene.ordinal !== index + 1) {
      issues.push({
        code: 'TEMPLATE_INVALID',
        message: `Сцена ${index + 1}: ordinal должен идти подряд 1..N (сейчас ${scene.ordinal})`,
        ...context,
      });
    }
    if (!Number.isFinite(scene.duration_sec) || scene.duration_sec <= 0) {
      issues.push({
        code: 'TEMPLATE_INVALID',
        message: `Сцена ${ordinal}: duration_sec должен быть > 0`,
        ...context,
      });
    } else {
      totalDuration += scene.duration_sec;
    }
    if (!(COMPOSITION_TRANSITIONS as readonly string[]).includes(scene.transition)) {
      issues.push({
        code: 'TEMPLATE_INVALID',
        message: `Сцена ${ordinal}: недопустимый transition ${String(scene.transition)}`,
        ...context,
      });
    } else if (!isTransitionDurationValid(scene.transition, scene.transition_duration_sec)) {
      issues.push({
        code: 'TEMPLATE_INVALID',
        message: `Сцена ${ordinal}: недопустимая длительность перехода ${scene.transition_duration_sec} для ${scene.transition}`,
        ...context,
      });
    }

    if (scene.background.type === 'color') {
      if (!isValidHexColor(scene.background.color)) {
        issues.push({
          code: 'TEMPLATE_INVALID',
          message: `Сцена ${ordinal}: background.color должен быть #RRGGBB`,
          ...context,
        });
      } else if (resolveTextColor(scene.background.color, input.colorPalette) === null) {
        issues.push({
          code: 'TEMPLATE_INVALID',
          message: `Сцена ${ordinal}: ни один цвет палитры не даёт контраст ≥${DESIGN_CODE_V1.contrastMin}:1 к фону ${scene.background.color}`,
          ...context,
        });
      }
    } else if (scene.background.type === 'media') {
      if (scene.media.length === 0) {
        issues.push({
          code: 'TEMPLATE_INVALID',
          message: `Сцена ${ordinal}: background=media требует медиа сцены`,
          ...context,
        });
      }
      if (resolveMediaTextColor(input.colorPalette) === null) {
        issues.push({
          code: 'TEMPLATE_INVALID',
          message: `Сцена ${ordinal}: палитра/подложка не дают контраст ≥${DESIGN_CODE_V1.contrastMin}:1 для текста на медиа`,
          ...context,
        });
      }
    } else {
      issues.push({
        code: 'TEMPLATE_INVALID',
        message: `Сцена ${ordinal}: background.type только color|media`,
        ...context,
      });
    }

    const seenOrders = new Set<number>();
    for (const ref of scene.media) {
      const refContext = { scene_ordinal: ordinal, asset_id: ref.asset_id };
      uniqueAssetIds.add(ref.asset_id);
      if (!Number.isInteger(ref.order) || ref.order < 1) {
        issues.push({
          code: 'TEMPLATE_INVALID',
          message: `Сцена ${ordinal}: media.order должен быть целым ≥ 1`,
          ...refContext,
        });
      } else if (seenOrders.has(ref.order)) {
        issues.push({
          code: 'TEMPLATE_INVALID',
          message: `Сцена ${ordinal}: дубль media.order ${ref.order}`,
          ...refContext,
        });
      } else {
        seenOrders.add(ref.order);
      }
      if (ref.in_sec !== undefined && (!Number.isFinite(ref.in_sec) || ref.in_sec < 0)) {
        issues.push({
          code: 'TEMPLATE_INVALID',
          message: `Сцена ${ordinal}: media.in_sec должен быть ≥ 0`,
          ...refContext,
        });
      }
      if (ref.out_sec !== undefined && (!Number.isFinite(ref.out_sec) || ref.out_sec < 0)) {
        issues.push({
          code: 'TEMPLATE_INVALID',
          message: `Сцена ${ordinal}: media.out_sec должен быть ≥ 0`,
          ...refContext,
        });
      }
      if (ref.in_sec !== undefined && ref.out_sec !== undefined && ref.out_sec <= ref.in_sec) {
        issues.push({
          code: 'TEMPLATE_INVALID',
          message: `Сцена ${ordinal}: media.out_sec должен быть больше in_sec`,
          ...refContext,
        });
      }
      if (ref.mute !== true) {
        issues.push({
          code: 'TEMPLATE_AUDIO_UNSUPPORTED',
          message: `Сцена ${ordinal}: звук фиксированных медиа запрещён, mute должен быть true`,
          ...refContext,
        });
      }
      if (ref.fit !== 'cover' && ref.fit !== 'contain') {
        issues.push({
          code: 'TEMPLATE_INVALID',
          message: `Сцена ${ordinal}: media.fit только cover|contain`,
          ...refContext,
        });
      }
      if (ref.position !== 'center' && ref.position !== 'top' && ref.position !== 'bottom') {
        issues.push({
          code: 'TEMPLATE_INVALID',
          message: `Сцена ${ordinal}: media.position только center|top|bottom`,
          ...refContext,
        });
      }

      const asset = assets.get(ref.asset_id);
      if (!asset) {
        issues.push({
          code: 'TEMPLATE_MEDIA_UNAVAILABLE',
          message: `Сцена ${ordinal}: медиа-ассет ${ref.asset_id} не найден`,
          ...refContext,
        });
        continue;
      }
      foundKinds.add(asset.kind);
      if (asset.status !== 'active') {
        issues.push({
          code: 'TEMPLATE_MEDIA_UNAVAILABLE',
          message: `Сцена ${ordinal}: медиа-ассет ${ref.asset_id} архивирован`,
          ...refContext,
        });
      }
      if (!templateMediaRightsConfirmed(asset) && !asset.owner_risk) {
        issues.push({
          code: 'TEMPLATE_MEDIA_RIGHTS_REQUIRED',
          message: `Сцена ${ordinal}: у медиа-ассета ${ref.asset_id} не подтверждены права`,
          ...refContext,
        });
      }
      if (asset.checksum !== ref.checksum) {
        issues.push({
          code: 'TEMPLATE_MEDIA_CHECKSUM_MISMATCH',
          message: `Сцена ${ordinal}: checksum медиа-ассета ${ref.asset_id} не совпадает с версией`,
          ...refContext,
        });
      }
      if (!allowedKinds.has(asset.kind)) {
        issues.push({
          code: 'TEMPLATE_MEDIA_UNSUPPORTED',
          message: `Сцена ${ordinal}: kind=${asset.kind} недопустим для ${type}`,
          ...refContext,
        });
      }
      if (
        asset.duration_sec !== null &&
        ref.out_sec !== undefined &&
        ref.out_sec > asset.duration_sec + 0.001
      ) {
        issues.push({
          code: 'TEMPLATE_INVALID',
          message: `Сцена ${ordinal}: out_sec медиа ${ref.asset_id} больше длительности ассета`,
          ...refContext,
        });
      }
    }

    if (scene.media.length === 0 && type !== 'quote_card') {
      const hasCtaRole = scene.text.some((text) => text.role === 'cta');
      if (!hasCtaRole) {
        issues.push({
          code: 'TEMPLATE_MEDIA_REQUIRED',
          message: `Сцена ${ordinal}: для ${type} нужен медиа-ассет (допустим цветной фон только у CTA-сцены)`,
          ...context,
        });
      }
    }
    if (scene.text.length === 0) {
      issues.push({
        code: 'TEMPLATE_INVALID',
        message: `Сцена ${ordinal}: text должен содержать 1..n текстовых слотов`,
        ...context,
      });
    }
    for (const text of scene.text) {
      const textContext = { scene_ordinal: ordinal, slot_id: text.slot_id };
      const specSlot = slotById.get(text.slot_id);
      if (!specSlot) {
        issues.push({
          code: 'TEMPLATE_INVALID',
          message: `Сцена ${ordinal}: слот ${text.slot_id} не существует в TemplateSpec.slots`,
          ...textContext,
        });
      } else if (specSlot.kind !== 'text') {
        issues.push({
          code: 'TEMPLATE_INVALID',
          message: `Сцена ${ordinal}: слот ${text.slot_id} должен быть kind=text`,
          ...textContext,
        });
      }
      if (referencedSlots.has(text.slot_id)) {
        issues.push({
          code: 'TEMPLATE_INVALID',
          message: `Слот ${text.slot_id} указан в композиции более одного раза`,
          ...textContext,
        });
      }
      referencedSlots.add(text.slot_id);
      if (!allowedRoles.has(text.role)) {
        issues.push({
          code: 'TEMPLATE_INVALID',
          message: `Сцена ${ordinal}, слот ${text.slot_id}: роль ${text.role} недопустима для ${type}`,
          ...textContext,
        });
      } else {
        if (text.role === 'cta') hasCta = true;
        const zone = getTextZoneSpec(text.role, designCodeVersion);
        if (!zone) {
          issues.push({
            code: 'TEMPLATE_INVALID',
            message: `Сцена ${ordinal}, слот ${text.slot_id}: роль ${text.role} недоступна в ${designCodeVersion}`,
            ...textContext,
          });
        } else if (
          text.max_lines !== undefined &&
          (!Number.isInteger(text.max_lines) || text.max_lines < 1 || text.max_lines > zone.maxLines)
        ) {
          issues.push({
            code: 'TEMPLATE_INVALID',
            message: `Сцена ${ordinal}, слот ${text.slot_id}: max_lines должно быть 1–${zone.maxLines}`,
            ...textContext,
          });
        }
      }
    }

    if (scene.ken_burns) {
      const ken = scene.ken_burns;
      if (
        !Number.isFinite(ken.scale_from) ||
        !Number.isFinite(ken.scale_to) ||
        ken.scale_from < KEN_BURNS_LIMITS.minScale ||
        ken.scale_to > KEN_BURNS_LIMITS.maxScale ||
        ken.scale_from > ken.scale_to
      ) {
        issues.push({
          code: 'TEMPLATE_INVALID',
          message: `Сцена ${ordinal}: ken_burns.scale должен быть ${KEN_BURNS_LIMITS.minScale}–${KEN_BURNS_LIMITS.maxScale} и не убывать`,
          ...context,
        });
      }
      const checkPan = (pan: number | undefined, key: string): void => {
        if (pan !== undefined && (!Number.isFinite(pan) || Math.abs(pan) > KEN_BURNS_LIMITS.maxPan)) {
          issues.push({
            code: 'TEMPLATE_INVALID',
            message: `Сцена ${ordinal}: ken_burns.${key} вне ±${KEN_BURNS_LIMITS.maxPan}`,
            ...context,
          });
        }
      };
      checkPan(ken.pan_x, 'pan_x');
      checkPan(ken.pan_y, 'pan_y');
    }
  }

  if (scenes.length >= DESIGN_CODE_V1.minScenes) {
    if (Math.abs(totalDuration - input.durationSec) > 0.001) {
      issues.push({
        code: 'TEMPLATE_INVALID',
        message: `Сумма длительностей сцен (${Math.round(totalDuration * 1000) / 1000}с) не равна durationSec шаблона (${input.durationSec}с)`,
      });
    }
    if (totalDuration > DESIGN_CODE_V1.maxDurationSec + 0.001) {
      issues.push({
        code: 'TEMPLATE_INVALID',
        message: `Сумма длительностей сцен превышает ${DESIGN_CODE_V1.maxDurationSec}с`,
      });
    }
  }
  if (!hasCta) {
    issues.push({ code: 'TEMPLATE_INVALID', message: 'В композиции нет CTA-слота (role=cta)' });
  }
  for (const slot of input.slots) {
    if (!referencedSlots.has(slot.id)) {
      issues.push({
        code: 'TEMPLATE_INVALID',
        message: `Слот ${slot.id} не размещён ни в одной сцене композиции`,
        slot_id: slot.id,
      });
    }
  }

  const rule = COMPOSITION_TYPE_MEDIA_RULES[type];
  if (uniqueAssetIds.size < rule.minUniqueAssets || uniqueAssetIds.size > rule.maxUniqueAssets) {
    issues.push({
      code: 'TEMPLATE_INVALID',
      message: `Для ${type} нужно ${rule.minUniqueAssets}–${rule.maxUniqueAssets} фиксированных медиа (сейчас ${uniqueAssetIds.size})`,
    });
  }
  if (rule.requiresAuthorVideo && !foundKinds.has('author_video')) {
    issues.push({
      code: 'TEMPLATE_MEDIA_REQUIRED',
      message: `Для ${type} нужно авторское видео (author_video)`,
    });
  }
  if (rule.requiresMeme && !foundKinds.has('meme')) {
    issues.push({
      code: 'TEMPLATE_MEDIA_REQUIRED',
      message: `Для ${type} нужен хотя бы один мем (meme)`,
    });
  }
}

function dedupeIssues(issues: TemplateFormIssue[]): TemplateFormIssue[] {
  const unique: TemplateFormIssue[] = [];
  const seen = new Set<string>();
  for (const issue of issues) {
    const key = [issue.code, issue.message, issue.scene_ordinal, issue.slot_id, issue.asset_id].join('|');
    if (seen.has(key)) continue;
    seen.add(key);
    unique.push(issue);
  }
  return unique;
}

/**
 * Полная предварительная проверка формы: формат полей, структура композиции,
 * активность/права/checksum медиа, роли/слоты, контраст, лимиты. Ошибки — с
 * кодом и сценой/слотом/ассетом. Окончательное решение — за API.
 */
export function checkTemplateForm(form: TemplateVersionForm, media: TemplateMediaDto[]): TemplateFormCheck {
  const issues: TemplateFormIssue[] = [];
  const input = buildTemplateInput(form, issues);
  validateComposition(input, media, issues);
  const layouts = buildTextLayouts(form);
  const warnings = buildSampleWarnings(form, layouts);
  return { input, issues: dedupeIssues(issues), warnings: dedupeIssues(warnings), layouts };
}

function parseMaxLines(value: string): number | undefined {
  const trimmed = value.trim();
  if (trimmed.length === 0) return undefined;
  const parsed = Number(trimmed);
  return Number.isInteger(parsed) ? parsed : undefined;
}

/** Раскладка примера текста по версии дизайн-кода формы (тот же layoutText, что и на API). */
export function buildTextLayouts(form: TemplateVersionForm): TemplateTextLayout[] {
  const fontFamily = form.fonts.map((font) => font.trim()).find((font) => isAllowedFont(font)) ?? 'DejaVu Sans';
  const slots = new Map<string, SlotForm>();
  for (const slot of form.slots) slots.set(slot.id.trim(), slot);
  const layouts: TemplateTextLayout[] = [];
  for (const [sceneIndex, scene] of form.scenes.entries()) {
    const plate = scene.background_type === 'media';
    for (const ref of scene.text) {
      const slot = slots.get(ref.slot_id);
      if (!slot) continue;
      const text = slot.sampleText;
      if (text.trim().length === 0) continue;
      const zone = getTextZoneSpec(ref.role, form.designCodeVersion);
      if (!zone) continue;
      const layout = layoutText({
        text,
        role: ref.role,
        fontFamily,
        maxLines: parseMaxLines(ref.max_lines),
        plate,
        designCodeVersion: form.designCodeVersion,
      });
      layouts.push({
        sceneOrdinal: sceneIndex + 1,
        slotId: ref.slot_id,
        role: ref.role,
        text,
        lines: layout.lines,
        fontSizePx: layout.fontSizePx,
        lineHeight: layout.lineHeight,
        maxLines: layout.maxLines,
        maxWidthPx: layout.maxWidthPx,
        fits: layout.fits,
        unsupportedGlyphs: layout.unsupportedGlyphs,
        plate,
        zone,
      });
    }
  }
  return layouts;
}

function buildSampleWarnings(form: TemplateVersionForm, layouts: TemplateTextLayout[]): TemplateFormIssue[] {
  const warnings: TemplateFormIssue[] = [];
  const slots = new Map<string, SlotForm>();
  for (const slot of form.slots) slots.set(slot.id.trim(), slot);
  for (const layout of layouts) {
    const slot = slots.get(layout.slotId);
    const context = { scene_ordinal: layout.sceneOrdinal, slot_id: layout.slotId };
    if (layout.unsupportedGlyphs.length > 0) {
      warnings.push({
        code: 'TEMPLATE_INVALID',
        message: `Пример слота ${layout.slotId}: символы без глифа в шрифте — ${layout.unsupportedGlyphs.join(' ')}`,
        ...context,
      });
    }
    if (!layout.fits) {
      warnings.push({
        code: 'TEXT_OVERFLOW',
        message: `Пример слота ${layout.slotId} не помещается в зону ${layout.role} даже на минимальном шрифте ${layout.fontSizePx}px (сцена ${layout.sceneOrdinal})`,
        ...context,
      });
    }
    if (slot) {
      const maxChars = Number(slot.maxChars);
      if (Number.isInteger(maxChars) && layout.text.length > maxChars) {
        warnings.push({
          code: 'TEXT_OVERFLOW',
          message: `Пример слота ${layout.slotId} длиннее maxChars (${layout.text.length} > ${maxChars})`,
          ...context,
        });
      }
    }
  }
  return warnings;
}

// ---------------------------------------------------------------- работа с медиа в форме

export function mediaRefAsset(
  ref: Pick<MediaRefForm, 'asset_id'>,
  media: TemplateMediaDto[],
): TemplateMediaDto | null {
  return media.find((asset) => asset.id === ref.asset_id) ?? null;
}
