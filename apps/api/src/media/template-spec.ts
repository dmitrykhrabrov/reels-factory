import {
  COMPOSITION_SLOT_ROLES,
  COMPOSITION_TRANSITIONS,
  DESIGN_CODE_VERSION,
  MEDIA_SLOT_KINDS,
  TEMPLATE_CATEGORIES,
  TEMPLATE_SLOT_KINDS,
  TEMPLATE_STATUSES,
  getTextZoneSpec,
  isCompositionType,
  isDesignCodeVersion,
  layoutText,
  type CompositionSlotRole,
  type CompositionTransition,
  type CompositionType,
  type DesignCodeVersion,
  type MediaSlotKind,
  type StoryboardV1,
  type TemplateAudioPolicy,
  type TemplateCategory,
  type TemplateComposition,
  type TemplateDurationRange,
  type TemplateMediaScene,
  type TemplateMediaSlot,
  type TemplateSpec,
  type TemplateSpecSlot,
  type TemplateSlotKind,
  type TemplateStoryboardMode,
  type TemplateTransitionOptions,
} from '@reels/contracts';

export interface TemplateSpecInput {
  id?: string;
  version?: string;
  title?: unknown;
  description?: unknown;
  category?: unknown;
  language?: unknown;
  durationSec?: unknown;
  sceneCount?: unknown;
  aspectRatio?: unknown;
  resolution?: unknown;
  fps?: unknown;
  tags?: unknown;
  slots?: unknown;
  visualStyle?: unknown;
  textStyle?: unknown;
  colorPalette?: unknown;
  fonts?: unknown;
  logoSlot?: unknown;
  authorVideoSlot?: unknown;
  musicMood?: unknown;
  rights?: unknown;
  source?: unknown;
  examples?: unknown;
  status?: unknown;
  // Sprint 3.5: конфиг 4 типов аддитивно к TemplateSpec.
  composition_type?: unknown;
  design_code_version?: unknown;
  composition?: unknown;
  // Media-RAG (ADR-025): новые версии шаблонов с media-слотами.
  storyboard_mode?: unknown;
  duration_range?: unknown;
  scenes?: unknown;
  audio_policy?: unknown;
}

export interface TemplateSpecLimits {
  maxScenes: number;
  maxDurationSec: number;
}

export interface TemplateSpecValidation {
  ok: boolean;
  issues: string[];
  spec?: TemplateSpec;
}

const STRING = (value: unknown): value is string => typeof value === 'string' && value.trim().length > 0;
const TEXT_LIST = (value: unknown, maxItems: number): string[] =>
  Array.isArray(value)
    ? value.filter((v): v is string => typeof v === 'string' && v.trim().length > 0).slice(0, maxItems)
    : [];

/**
 * Валидация TemplateSpec (TZ §3.3, docs/template-design.md). Ничего не обрезает
 * молча: неверные поля — явные issues, рендер/выбор не выполняются.
 */
export function validateTemplateSpec(input: TemplateSpecInput, limits: TemplateSpecLimits): TemplateSpecValidation {
  const issues: string[] = [];
  if (!STRING(input.title) || input.title.length > 200) issues.push('title: обязателен, до 200 символов');
  if (!STRING(input.description) || input.description.length > 4000) {
    issues.push('description: обязателен, до 4000 символов');
  }
  if (typeof input.category !== 'string' || !(TEMPLATE_CATEGORIES as readonly string[]).includes(input.category)) {
    issues.push(`category: одна из ${TEMPLATE_CATEGORIES.join(', ')}`);
  }
  if (input.language !== undefined && input.language !== 'ru') issues.push('language: только ru');
  const durationSec = typeof input.durationSec === 'number' ? input.durationSec : Number(input.durationSec);
  if (!Number.isInteger(durationSec) || durationSec < 1 || durationSec > limits.maxDurationSec) {
    issues.push(`durationSec: целое 1–${limits.maxDurationSec}`);
  }
  const sceneCount = typeof input.sceneCount === 'number' ? input.sceneCount : Number(input.sceneCount);
  if (!Number.isInteger(sceneCount) || sceneCount < 3 || sceneCount > limits.maxScenes) {
    issues.push(`sceneCount: целое 3–${limits.maxScenes}`);
  }
  if (input.aspectRatio !== undefined && input.aspectRatio !== '9:16') issues.push('aspectRatio: только 9:16');
  if (input.resolution !== undefined && input.resolution !== '1080x1920') issues.push('resolution: только 1080x1920');
  if (input.fps !== undefined && input.fps !== 30) issues.push('fps: только 30');

  const slots: TemplateSpecSlot[] = [];
  if (!Array.isArray(input.slots) || input.slots.length === 0) {
    issues.push('slots: нужен хотя бы один слот');
  } else {
    const seen = new Set<string>();
    for (const [index, raw] of input.slots.entries()) {
      if (!raw || typeof raw !== 'object') {
        issues.push(`slots/${index}: ожидается объект`);
        continue;
      }
      const s = raw as Record<string, unknown>;
      const id = typeof s.id === 'string' ? s.id.trim() : '';
      if (!id || id.length > 100) issues.push(`slots/${index}/id: обязателен, до 100 символов`);
      if (seen.has(id)) issues.push(`slots/${index}/id: дубль ${id}`);
      seen.add(id);
      if (typeof s.kind !== 'string' || !(TEMPLATE_SLOT_KINDS as readonly string[]).includes(s.kind)) {
        issues.push(`slots/${index}/kind: один из ${TEMPLATE_SLOT_KINDS.join(', ')}`);
      }
      if (typeof s.required !== 'boolean') issues.push(`slots/${index}/required: boolean`);
      let maxChars: number | undefined;
      if (s.kind === 'text') {
        const mc = typeof s.maxChars === 'number' ? s.maxChars : Number(s.maxChars);
        if (!Number.isInteger(mc) || mc < 1 || mc > 2000) {
          issues.push(`slots/${index}/maxChars: для text целое 1–2000`);
        } else maxChars = mc;
      }
      if (!STRING(s.description)) issues.push(`slots/${index}/description: обязателен`);
      slots.push({
        id,
        kind: (typeof s.kind === 'string' ? s.kind : 'text') as TemplateSlotKind,
        required: Boolean(s.required),
        ...(maxChars !== undefined ? { maxChars } : {}),
        description: typeof s.description === 'string' ? s.description : '',
      });
    }
  }

  if (!STRING(input.visualStyle)) issues.push('visualStyle: обязателен');
  if (!STRING(input.textStyle)) issues.push('textStyle: обязателен');
  if (!Array.isArray(input.colorPalette) || input.colorPalette.length < 1 || input.colorPalette.length > 8) {
    issues.push('colorPalette: 1–8 цветов');
  }
  if (!Array.isArray(input.fonts) || input.fonts.length < 1 || input.fonts.length > 2) {
    issues.push('fonts: 1–2 шрифта');
  }
  if (typeof input.rights !== 'string' || input.rights.trim().length === 0) {
    issues.push('rights: обязателен (own/licensed/user_provided)');
  }
  if (!STRING(input.source)) issues.push('source: обязателен');
  if (input.design_code_version !== undefined && !isDesignCodeVersion(input.design_code_version)) {
    issues.push(`design_code_version: одна из design-code.v1, design-code.v2, design-code.v3, design-code.v4`);
  }

  // Media-RAG (ADR-025, TZ §5.6): новые версии шаблонов. Старые версии без этих
  // полей остаются валидными историей и не переписываются.
  let storyboardMode: TemplateStoryboardMode | undefined;
  if (input.storyboard_mode !== undefined) {
    if (input.storyboard_mode !== 'llm_tools') {
      issues.push('storyboard_mode: поддерживается только llm_tools');
    } else {
      storyboardMode = 'llm_tools';
    }
  }
  let durationRange: TemplateDurationRange | undefined;
  if (input.duration_range !== undefined) {
    const raw = input.duration_range as Record<string, unknown> | null;
    const minSec = raw && typeof raw === 'object' ? Number(raw.min_sec) : Number.NaN;
    const maxSec = raw && typeof raw === 'object' ? Number(raw.max_sec) : Number.NaN;
    if (
      !raw ||
      typeof raw !== 'object' ||
      !Number.isFinite(minSec) ||
      !Number.isFinite(maxSec) ||
      minSec <= 0 ||
      maxSec > limits.maxDurationSec ||
      minSec > maxSec
    ) {
      issues.push(`duration_range: {min_sec, max_sec}, 0 < min ≤ max ≤ ${limits.maxDurationSec}`);
    } else {
      durationRange = { min_sec: minSec, max_sec: maxSec };
    }
  }
  let audioPolicy: TemplateAudioPolicy | undefined;
  if (input.audio_policy !== undefined) {
    const raw = input.audio_policy as Record<string, unknown> | null;
    if (!raw || typeof raw !== 'object' || typeof raw.allowed !== 'boolean') {
      issues.push('audio_policy: {allowed: boolean, mood?}');
    } else {
      audioPolicy = {
        allowed: raw.allowed,
        ...(typeof raw.mood === 'string' && raw.mood.trim().length > 0 ? { mood: raw.mood.trim() } : {}),
      };
    }
  }
  let mediaScenes: TemplateMediaScene[] | undefined;
  if (input.scenes !== undefined) {
    if (!Array.isArray(input.scenes) || input.scenes.length < 3 || input.scenes.length > limits.maxScenes) {
      issues.push(`scenes: массив из 3–${limits.maxScenes} media-сцен`);
    } else {
      const parsedScenes: TemplateMediaScene[] = [];
      const ordinals = new Set<number>();
      const templateSlotIds = new Set(slots.map((slot) => slot.id));
      const textSlotIds = new Set(slots.filter((slot) => slot.kind === 'text').map((slot) => slot.id));
      for (const [sceneIndex, rawScene] of input.scenes.entries()) {
        const scene = rawScene as Record<string, unknown> | null;
        if (!scene || typeof scene !== 'object') {
          issues.push(`scenes/${sceneIndex}: ожидается объект`);
          continue;
        }
        const ordinal = Number(scene.ordinal);
        if (!Number.isInteger(ordinal) || ordinal < 1 || ordinal > limits.maxScenes) {
          issues.push(`scenes/${sceneIndex}/ordinal: целое 1–${limits.maxScenes}`);
        } else if (ordinals.has(ordinal)) {
          issues.push(`scenes/${sceneIndex}/ordinal: дубль ${ordinal}`);
        } else {
          ordinals.add(ordinal);
        }
        let minDuration: number | undefined;
        if (scene.min_duration_sec !== undefined) {
          const value = Number(scene.min_duration_sec);
          if (!Number.isFinite(value) || value <= 0 || value > limits.maxDurationSec) {
            issues.push(`scenes/${sceneIndex}/min_duration_sec: 0 < значение ≤ ${limits.maxDurationSec}`);
          } else {
            minDuration = value;
          }
        }
        const rawTransition = scene.transition_options as Record<string, unknown> | null;
        let transitionOptions: TemplateTransitionOptions | undefined;
        if (!rawTransition || typeof rawTransition !== 'object') {
          issues.push(`scenes/${sceneIndex}/transition_options: обязателен`);
        } else {
          const allowedRaw = Array.isArray(rawTransition.allowed) ? rawTransition.allowed : [];
          const allowed = allowedRaw.filter(
            (item): item is CompositionTransition =>
              typeof item === 'string' && (COMPOSITION_TRANSITIONS as readonly string[]).includes(item),
          );
          const durationRaw = rawTransition.duration_sec as Record<string, unknown> | null;
          const dMin = durationRaw && typeof durationRaw === 'object' ? Number(durationRaw.min) : Number.NaN;
          const dMax = durationRaw && typeof durationRaw === 'object' ? Number(durationRaw.max) : Number.NaN;
          if (allowed.length === 0 || allowed.length !== allowedRaw.length) {
            issues.push(`scenes/${sceneIndex}/transition_options/allowed: непустой набор из ${COMPOSITION_TRANSITIONS.join(', ')}`);
          }
          if (!Number.isFinite(dMin) || !Number.isFinite(dMax) || dMin < 0 || dMax < dMin || dMax > 5) {
            issues.push(`scenes/${sceneIndex}/transition_options/duration_sec: 0 ≤ min ≤ max ≤ 5`);
          } else {
            transitionOptions = { allowed, duration_sec: { min: dMin, max: dMax } };
          }
        }
        const rawSlots = Array.isArray(scene.media_slots) ? scene.media_slots : [];
        if (rawSlots.length === 0) issues.push(`scenes/${sceneIndex}/media_slots: нужен хотя бы один media-слот`);
        const mediaSlots: TemplateMediaSlot[] = [];
        const seenSlotIds = new Set<string>();
        for (const [slotIndex, rawSlot] of rawSlots.entries()) {
          const slot = rawSlot as Record<string, unknown> | null;
          if (!slot || typeof slot !== 'object') {
            issues.push(`scenes/${sceneIndex}/media_slots/${slotIndex}: ожидается объект`);
            continue;
          }
          const slotId = typeof slot.slot_id === 'string' ? slot.slot_id.trim() : '';
          if (!slotId || slotId.length > 100) issues.push(`scenes/${sceneIndex}/media_slots/${slotIndex}/slot_id: обязателен, до 100 символов`);
          if (seenSlotIds.has(slotId)) issues.push(`scenes/${sceneIndex}/media_slots/${slotIndex}/slot_id: дубль ${slotId}`);
          seenSlotIds.add(slotId);
          if (typeof slot.kind !== 'string' || !(MEDIA_SLOT_KINDS as readonly string[]).includes(slot.kind)) {
            issues.push(`scenes/${sceneIndex}/media_slots/${slotIndex}/kind: один из ${MEDIA_SLOT_KINDS.join(', ')}`);
          }
          const minCount = Number(slot.min_count);
          const maxCount = Number(slot.max_count);
          if (
            !Number.isInteger(minCount) ||
            !Number.isInteger(maxCount) ||
            minCount < 0 ||
            maxCount < 1 ||
            maxCount > 20 ||
            minCount > maxCount
          ) {
            issues.push(`scenes/${sceneIndex}/media_slots/${slotIndex}: 0 ≤ min_count ≤ max_count, max_count 1–20`);
          }
          mediaSlots.push({
            slot_id: slotId,
            kind: (typeof slot.kind === 'string' ? slot.kind : 'photo') as MediaSlotKind,
            ...(typeof slot.role === 'string' && slot.role.trim().length > 0 ? { role: slot.role.trim() } : {}),
            min_count: Number.isFinite(minCount) ? minCount : 0,
            max_count: Number.isFinite(maxCount) ? maxCount : 1,
          });
        }
        const rawText = Array.isArray(scene.text) ? scene.text : [];
        if (rawText.length === 0) issues.push(`scenes/${sceneIndex}/text: нужен хотя бы один текстовый слот`);
        const text: TemplateMediaScene['text'] = [];
        for (const [textIndex, rawTextSlot] of rawText.entries()) {
          const textSlot = rawTextSlot as Record<string, unknown> | null;
          if (!textSlot || typeof textSlot !== 'object') {
            issues.push(`scenes/${sceneIndex}/text/${textIndex}: ожидается объект`);
            continue;
          }
          const slotId = typeof textSlot.slot_id === 'string' ? textSlot.slot_id.trim() : '';
          if (!slotId || !textSlotIds.has(slotId)) {
            issues.push(`scenes/${sceneIndex}/text/${textIndex}/slot_id: текст должен ссылаться на текстовый слот шаблона`);
          }
          if (typeof textSlot.role !== 'string' || !(COMPOSITION_SLOT_ROLES as readonly string[]).includes(textSlot.role)) {
            issues.push(`scenes/${sceneIndex}/text/${textIndex}/role: один из ${COMPOSITION_SLOT_ROLES.join(', ')}`);
          }
          if (slotId && templateSlotIds.has(slotId)) {
            text.push({ slot_id: slotId, role: textSlot.role as CompositionSlotRole });
          }
        }
        if (transitionOptions) {
          parsedScenes.push({
            ordinal,
            ...(minDuration !== undefined ? { min_duration_sec: minDuration } : {}),
            transition_options: transitionOptions,
            media_slots: mediaSlots,
            text,
          });
        }
      }
      mediaScenes = parsedScenes;
    }
  }
  if (storyboardMode === 'llm_tools') {
    if (!durationRange) issues.push('duration_range: обязателен для storyboard_mode=llm_tools');
    if (!mediaScenes) issues.push('scenes: обязательны media-сцены для storyboard_mode=llm_tools');
    if (!audioPolicy) issues.push('audio_policy: обязательна для storyboard_mode=llm_tools');
    if (!isCompositionType(input.composition_type)) issues.push('composition_type: обязателен для storyboard_mode=llm_tools');
  }

  let status: TemplateSpec['status'] = 'draft';
  if (input.status !== undefined) {
    if (typeof input.status !== 'string' || !(TEMPLATE_STATUSES as readonly string[]).includes(input.status)) {
      issues.push(`status: один из ${TEMPLATE_STATUSES.join(', ')}`);
    } else status = input.status as TemplateSpec['status'];
  }

  if (issues.length > 0) return { ok: false, issues };
  const spec: TemplateSpec = {
    id: typeof input.id === 'string' ? input.id : '',
    version: typeof input.version === 'string' ? input.version : '',
    title: String(input.title).trim(),
    description: String(input.description).trim(),
    category: input.category as TemplateCategory,
    language: 'ru',
    durationSec,
    sceneCount,
    aspectRatio: '9:16',
    resolution: '1080x1920',
    fps: 30,
    tags: TEXT_LIST(input.tags, 30),
    slots,
    visualStyle: String(input.visualStyle).trim(),
    textStyle: String(input.textStyle).trim(),
    colorPalette: TEXT_LIST(input.colorPalette, 8),
    fonts: TEXT_LIST(input.fonts, 2),
    ...(typeof input.logoSlot === 'string' && input.logoSlot ? { logoSlot: input.logoSlot } : {}),
    ...(typeof input.authorVideoSlot === 'string' && input.authorVideoSlot ? { authorVideoSlot: input.authorVideoSlot } : {}),
    ...(typeof input.musicMood === 'string' && input.musicMood ? { musicMood: input.musicMood } : {}),
    rights: input.rights as TemplateSpec['rights'],
    source: String(input.source).trim(),
    examples: TEXT_LIST(input.examples, 20),
    status,
    ...(input.composition_type !== undefined
      ? { composition_type: input.composition_type as CompositionType }
      : {}),
    ...(input.design_code_version !== undefined
      ? { design_code_version: input.design_code_version as DesignCodeVersion }
      : {}),
    ...(input.composition !== undefined
      ? { composition: input.composition as TemplateComposition }
      : {}),
    ...(storyboardMode !== undefined ? { storyboard_mode: storyboardMode } : {}),
    ...(durationRange !== undefined ? { duration_range: durationRange } : {}),
    ...(mediaScenes !== undefined ? { scenes: mediaScenes } : {}),
    ...(audioPolicy !== undefined ? { audio_policy: audioPolicy } : {}),
  };
  return { ok: true, issues: [], spec };
}

export interface CompatibilityError {
  code: 'TEMPLATE_INCOMPATIBLE' | 'TEXT_OVERFLOW' | 'TEMPLATE_INVALID' | 'COMPOSITION_UNSUPPORTED';
  message: string;
  scene_ordinal?: number;
  slot_id?: string;
}

export interface CompatibilityResult {
  ok: boolean;
  issues: string[];
  /** Машиночитаемые коды для 4xx/статуса draft (TZ §7.2). */
  errors: CompatibilityError[];
}

/**
 * Совместимость TemplateSpec со сценарием/раскадровкой (TZ §3.3, §7.2):
 * обязательные слоты, типы, maxChars, число сцен, длительность, права. Для
 * версий 4 типов дополнительно проверяются фактическая раскладка текста по
 * версии design-code (v1/v2) и привязка текстовых слотов к сценам композиции. pixelCap —
 * справочная оценка и не является условием совместимости (F-05/B2). Никакой
 * молчаливой обрезки/подмены.
 */
export function checkTemplateCompatibility(
  spec: TemplateSpec,
  storyboard: StoryboardV1,
  options: { templateId?: string; templateVersion?: string; scriptDurationSec?: number; requireTemplateMatch?: boolean } = {},
): CompatibilityResult {
  const issues: string[] = [];
  const errors: CompatibilityError[] = [];
  const push = (code: CompatibilityError['code'], message: string, context: Partial<CompatibilityError> = {}): void => {
    issues.push(message);
    errors.push({ code, message, ...context });
  };
  if (!spec.rights || spec.rights.trim() === '') {
    push('TEMPLATE_INCOMPATIBLE', 'у шаблона не подтверждены права (rights)');
  }
  if (spec.status !== 'active') {
    push('TEMPLATE_INCOMPATIBLE', `шаблон не активен: ${spec.status}`);
  }
  if (options.requireTemplateMatch) {
    if (options.templateId && storyboard.template_id !== options.templateId) {
      push('TEMPLATE_INCOMPATIBLE', 'раскадровка относится к другому шаблону');
    }
    if (options.templateVersion && storyboard.template_version !== options.templateVersion) {
      push('TEMPLATE_INCOMPATIBLE', 'раскадровка относится к другой версии шаблона');
    }
  }
  if (storyboard.scenes.length !== spec.sceneCount) {
    push(
      'TEMPLATE_INCOMPATIBLE',
      `число сцен раскадровки (${storyboard.scenes.length}) не равно sceneCount шаблона (${spec.sceneCount})`,
    );
  }
  const totalSceneDuration = storyboard.scenes.reduce((sum, scene) => sum + Number(scene.duration_sec || 0), 0);
  if (totalSceneDuration > spec.durationSec) {
    push(
      'TEMPLATE_INCOMPATIBLE',
      `длительность раскадровки ${totalSceneDuration}с превышает durationSec шаблона ${spec.durationSec}с`,
    );
  }
  if (totalSceneDuration > 30) push('TEMPLATE_INCOMPATIBLE', 'длительность раскадровки превышает 30 секунд');
  if (options.scriptDurationSec !== undefined && options.scriptDurationSec > spec.durationSec) {
    push(
      'TEMPLATE_INCOMPATIBLE',
      `длительность сценария ${options.scriptDurationSec}с превышает durationSec шаблона ${spec.durationSec}с`,
    );
  }
  if (spec.durationSec > 30) push('TEMPLATE_INCOMPATIBLE', 'durationSec шаблона превышает 30 секунд');

  const hasComposition = isCompositionType(spec.composition_type) && spec.composition !== undefined;
  const compositionType = hasComposition ? (spec.composition_type as CompositionType) : null;
  if (spec.composition_type !== undefined && !isCompositionType(spec.composition_type)) {
    push('COMPOSITION_UNSUPPORTED', `неизвестный тип композиции: ${String(spec.composition_type)}`);
  }
  const compositionScenes = hasComposition ? spec.composition!.scenes : [];
  if (hasComposition && storyboard.scenes.length !== compositionScenes.length) {
    push(
      'TEMPLATE_INCOMPATIBLE',
      `число сцен раскадровки (${storyboard.scenes.length}) не равно числу сцен композиции (${compositionScenes.length})`,
    );
  }
  // Текстовая привязка: slot_id → сцена/роль/фон из неизменяемой композиции.
  const designCodeVersion: DesignCodeVersion = isDesignCodeVersion(spec.design_code_version)
    ? spec.design_code_version
    : DESIGN_CODE_VERSION;
  const assignment = new Map<
    string,
    { role: CompositionSlotRole; maxLines: number; sceneOrdinal: number; plate: boolean }
  >();
  if (hasComposition) {
    for (const scene of compositionScenes) {
      for (const textSlot of scene.text) {
        const zone = getTextZoneSpec(textSlot.role, designCodeVersion, compositionType ?? undefined);
        if (!zone) {
          push(
            'TEMPLATE_INVALID',
            `Сцена ${scene.ordinal}, слот ${textSlot.slot_id}: роль ${textSlot.role} недоступна в ${designCodeVersion}`,
            { scene_ordinal: scene.ordinal, slot_id: textSlot.slot_id },
          );
          continue;
        }
        assignment.set(textSlot.slot_id, {
          role: textSlot.role,
          maxLines: Math.min(zone.maxLines, textSlot.max_lines ?? zone.maxLines),
          sceneOrdinal: scene.ordinal,
          plate: scene.background.type === 'media',
        });
      }
    }
  }

  const provided = new Map<string, string>();
  for (const slot of storyboard.slots) {
    if (provided.has(slot.slot_id)) push('TEMPLATE_INCOMPATIBLE', `слот ${slot.slot_id} заполнен более одного раза`, { slot_id: slot.slot_id });
    provided.set(slot.slot_id, slot.content ?? '');
    if (slot.scene_ordinal < 1 || slot.scene_ordinal > spec.sceneCount) {
      push('TEMPLATE_INCOMPATIBLE', `слот ${slot.slot_id} ссылается на несуществующую сцену`, { slot_id: slot.slot_id });
    }
  }
  const known = new Map(spec.slots.map((slot) => [slot.id, slot]));
  for (const [slotId] of provided) {
    if (!known.has(slotId)) push('TEMPLATE_INCOMPATIBLE', `неизвестный слот шаблона: ${slotId}`, { slot_id: slotId });
    if (hasComposition && known.has(slotId) && !assignment.has(slotId)) {
      push('TEMPLATE_INCOMPATIBLE', `слот ${slotId} не размещён в композиции шаблона`, { slot_id: slotId });
    }
  }
  for (const slot of spec.slots) {
    const content = provided.get(slot.id);
    const target = assignment.get(slot.id);
    const empty = content === undefined || (hasComposition && content.trim().length === 0);
    if (slot.required && empty) {
      push('TEMPLATE_INCOMPATIBLE', `не заполнен обязательный слот ${slot.id}`, {
        slot_id: slot.id,
        ...(target ? { scene_ordinal: target.sceneOrdinal } : {}),
      });
      continue;
    }
    const maxChars = slot.maxChars;
    if (content !== undefined && slot.kind === 'text' && maxChars !== undefined && content.length > maxChars) {
      if (hasComposition) {
        push('TEXT_OVERFLOW', `текст слота ${slot.id} длиннее ${maxChars} символов`, {
          slot_id: slot.id,
          ...(target ? { scene_ordinal: target.sceneOrdinal } : {}),
        });
      } else {
        push('TEMPLATE_INCOMPATIBLE', `текст слота ${slot.id} длиннее ${maxChars} символов`, {
          slot_id: slot.id,
        });
      }
      continue;
    }
    if (!hasComposition || content === undefined || content.trim().length === 0 || slot.kind !== 'text') continue;
    if (!target) continue; // уже отмечено выше
    const fontFamily = spec.fonts[0];
    if (!fontFamily) {
      push('TEMPLATE_INVALID', 'у шаблона не задан шрифт для раскладки текста', {
        slot_id: slot.id,
        scene_ordinal: target.sceneOrdinal,
      });
      continue;
    }
    const layout = layoutText({
      text: content,
      role: target.role,
      fontFamily,
      maxLines: target.maxLines,
      plate: target.plate,
      designCodeVersion,
      ...(compositionType !== null ? { compositionType } : {}),
    });
    if (layout.unsupportedGlyphs.length > 0) {
      push(
        'TEMPLATE_INVALID',
        `слот ${slot.id}: в тексте есть символы без глифов в шрифте ${fontFamily}`,
        { slot_id: slot.id, scene_ordinal: target.sceneOrdinal },
      );
      continue;
    }
    if (!layout.fits) {
      push(
        'TEXT_OVERFLOW',
        `слот ${slot.id} не помещается в зону ${target.role} при минимальном шрифте ${layout.fontSizePx}px: строк ${layout.lines.length} при лимите ${layout.maxLines} (сцена ${target.sceneOrdinal})`,
        { slot_id: slot.id, scene_ordinal: target.sceneOrdinal },
      );
    }
  }
  void compositionType;
  return { ok: errors.length === 0, issues, errors };
}

/** Собирает TemplateSpec из строки S1-шаблона (fallback для старых шаблонов без версии). */
export function specFromLegacyTemplate(row: {
  id: string;
  title: string;
  description: string;
  category: string;
  style: string;
  durationSec: number;
  sceneCount: number;
  slots: Array<{ id: string; required: boolean; maxChars: number; description: string }>;
  rights: string;
  source: string;
  status: string;
  version: string;
}): TemplateSpec {
  const category = (TEMPLATE_CATEGORIES as readonly string[]).includes(row.category) ? row.category : 'quote';
  return {
    id: row.id,
    version: row.version,
    title: row.title,
    description: row.description,
    category: category as TemplateCategory,
    language: 'ru',
    durationSec: Math.min(30, Math.max(1, row.durationSec)),
    sceneCount: Math.min(6, Math.max(3, row.sceneCount)),
    aspectRatio: '9:16',
    resolution: '1080x1920',
    fps: 30,
    tags: [],
    slots: row.slots.map((s) => ({
      id: s.id,
      kind: 'text' as const,
      required: s.required,
      maxChars: s.maxChars,
      description: s.description,
    })),
    visualStyle: row.style,
    textStyle: 'bold',
    colorPalette: ['#111111', '#ffffff', '#ffb703'],
    fonts: ['DejaVu Sans'],
    rights: row.rights as TemplateSpec['rights'],
    source: row.source,
    examples: [],
    status: (row.status as TemplateSpec['status']) ?? 'active',
  };
}
