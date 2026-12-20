import { createHash } from 'node:crypto';
import {
  COMPOSITION_TYPE_MEDIA_RULES,
  DESIGN_CODE_V1,
  DESIGN_CODE_V2_VERSION,
  DESIGN_CODE_VERSION,
  KEN_BURNS_LIMITS,
  LIST_SPEC,
  RENDERER_BUNDLE_VERSION,
  RENDER_MANIFEST_V2_ALLOWED_OPERATIONS,
  RENDER_MANIFEST_V2_SCHEMA_VERSION,
  RENDER_MANIFEST_V3_SCHEMA_VERSION,
  compositionRoleAllowlistFor,
  contrastRatio,
  getTextZoneSpec,
  isAllowedFont,
  isCompositionType,
  isDesignCodeVersion,
  isTransitionDurationValid,
  isValidHexColor,
  layoutText,
  plateWorstCaseBackground,
  resolveMediaTextColor,
  resolveTextColor,
  type CompositionSlotRole,
  type CompositionTransition,
  type CompositionType,
  type DesignCodeVersion,
  type RenderManifestV2,
  type RenderManifestV2Media,
  type RenderManifestV2Music,
  type RenderManifestV2Scene,
  type RenderManifestV2Text,
  type RenderManifestV3,
  type RenderManifestV3Audio,
  type RenderManifestV3Media,
  type RenderManifestV3Scene,
  type ScriptV1,
  type StoryboardV1,
  type StoryboardV3,
  type TemplateMediaKind,
  type TemplateSpec,
} from '@reels/contracts';
import { canonicalJson } from '../common/idempotency';
import type { CompositionAssetMap } from './composition';
import { layoutLegacySceneText } from './legacy-text-layout';

export const RENDER_MANIFEST_SCHEMA_VERSION = 'render-manifest.v1';

export interface RenderManifestMusic {
  track_id: string;
  storage_key: string;
  checksum: string;
  title: string;
  duration_sec: number | null;
}

export interface RenderManifestScene {
  ordinal: number;
  start_sec: number;
  duration_sec: number;
  text: string;
  visual_kind: string;
  visual_note: string;
  background_color: string;
}

export interface RenderManifest {
  schema_version: string;
  draft_version_id: string;
  job_id: string;
  template: {
    id: string;
    version: string;
    title: string;
    category: string;
    scene_count: number;
    duration_sec: number;
  };
  output: {
    aspect_ratio: '9:16';
    width: 1080;
    height: 1920;
    fps: 30;
    max_duration_sec: 30;
    video_codec: 'h264';
  };
  safe_zones: { top_px: number; bottom_px: number; side_px: number };
  fonts: string[];
  color_palette: string[];
  scenes: RenderManifestScene[];
  music: RenderManifestMusic | null;
  variants: { without_music: true; with_music: boolean };
  allowed_operations: ['color_background', 'drawtext', 'concat', 'h264', 'aac_music'];
  checksum: string;
}

function round3(value: number): number {
  return Math.round(value * 1000) / 1000;
}

/**
 * Собирает неизменяемый RenderManifest кодом (не моделью/пользователем):
 * никаких произвольных ffmpeg-команд, путей и фильтров — только allowlist.
 */
export function buildRenderManifest(input: {
  draftVersionId: string;
  jobId: string;
  spec: TemplateSpec;
  storyboard: StoryboardV1;
  script: ScriptV1 | null;
  music: RenderManifestMusic | null;
}): RenderManifest {
  const { spec, storyboard } = input;
  const scenes = storyboard.scenes.map((scene, index) => {
    const slotTexts = storyboard.slots
      .filter((slot) => slot.scene_ordinal === scene.ordinal && slot.content.trim().length > 0)
      .map((slot) => slot.content.trim());
    const scriptScene = input.script?.scenes.find((s) => s.ordinal === scene.ordinal);
    const text = slotTexts.length > 0 ? slotTexts.join('\n') : (scriptScene?.text ?? '');
    // S35-01 / B35-01: до очереди проверяем ту же раскладку, что и worker.
    // Схема v1 не меняется (layout не записывается в манифест), старые
    // манифесты не переписываются; уже созданные версии проверяются при рендере.
    if (text.trim().length > 0) {
      const layout = layoutLegacySceneText({ text, category: spec.category });
      if (layout.unsupportedGlyphs.length > 0) {
        throw new ManifestBuildError(
          'TEMPLATE_INVALID',
          `Сцена ${scene.ordinal}: в тексте есть символы без глифов в шрифте ${layout.fontFamily}`,
          scene.ordinal,
        );
      }
      if (!layout.fits) {
        throw new ManifestBuildError(
          'TEXT_OVERFLOW',
          `Сцена ${scene.ordinal}: текст не помещается в зону ${layout.role} при минимальном шрифте ${layout.fontSizePx}px`,
          scene.ordinal,
        );
      }
    }
    const palette = spec.colorPalette.length > 0 ? spec.colorPalette : ['#111111', '#ffffff'];
    return {
      ordinal: scene.ordinal,
      start_sec: round3(scene.start_sec),
      duration_sec: round3(scene.duration_sec),
      text,
      visual_kind: scene.visual_kind,
      visual_note: scene.visual_note,
      background_color: palette[index % palette.length] ?? '#111111',
    };
  });
  const base: Omit<RenderManifest, 'checksum'> = {
    schema_version: RENDER_MANIFEST_SCHEMA_VERSION,
    draft_version_id: input.draftVersionId,
    job_id: input.jobId,
    template: {
      id: spec.id,
      version: spec.version,
      title: spec.title,
      category: spec.category,
      scene_count: spec.sceneCount,
      duration_sec: spec.durationSec,
    },
    output: {
      aspect_ratio: '9:16',
      width: 1080,
      height: 1920,
      fps: 30,
      max_duration_sec: 30,
      video_codec: 'h264',
    },
    safe_zones: { top_px: 250, bottom_px: 350, side_px: 60 },
    fonts: spec.fonts.slice(0, 2),
    color_palette: spec.colorPalette.slice(0, 8),
    scenes,
    music: input.music,
    variants: { without_music: true, with_music: input.music !== null },
    allowed_operations: ['color_background', 'drawtext', 'concat', 'h264', 'aac_music'],
  };
  const checksum = createHash('sha256').update(canonicalJson(base)).digest('hex');
  return { ...base, checksum };
}

export function manifestTotalDurationSec(manifest: RenderManifest): number {
  return manifest.scenes.reduce((sum, scene) => sum + Number(scene.duration_sec || 0), 0);
}

// =====================================================================
// Sprint 3.5: RenderManifest v2 (Remotion)
// =====================================================================

export class ManifestBuildError extends Error {
  constructor(
    readonly code: string,
    message: string,
    readonly sceneOrdinal?: number,
    readonly slotId?: string,
    readonly assetId?: string,
  ) {
    super(message);
    this.name = 'ManifestBuildError';
  }
}

export interface BuildRenderManifestV2Input {
  draftVersionId: string;
  jobId: string;
  spec: TemplateSpec;
  storyboard: StoryboardV1;
  music: RenderManifestV2Music | null;
  assets: CompositionAssetMap;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * Собирает неизменяемый RenderManifest v2 только кодом из валидированной
 * раскадровки и замороженной версии шаблона. Тексты — по slot_id; сцены,
 * тайминги, переходы, медиа и роли — из конфига версии. Никаких URL/путей/
 * команд/фильтров от модели или пользователя.
 */
export function buildRenderManifestV2(input: BuildRenderManifestV2Input): RenderManifestV2 {
  const { spec, storyboard } = input;
  if (!isCompositionType(spec.composition_type) || !spec.composition) {
    throw new ManifestBuildError('COMPOSITION_UNSUPPORTED', 'У версии шаблона нет конфига композиции 4 типов');
  }
  const compositionType: CompositionType = spec.composition_type;
  const designCodeVersion: DesignCodeVersion = isDesignCodeVersion(spec.design_code_version)
    ? spec.design_code_version
    : DESIGN_CODE_VERSION;
  if (spec.design_code_version !== undefined && !isDesignCodeVersion(spec.design_code_version)) {
    throw new ManifestBuildError('TEMPLATE_INVALID', `Неподдерживаемая версия дизайн-кода: ${String(spec.design_code_version)}`);
  }
  if (designCodeVersion === DESIGN_CODE_V2_VERSION && compositionType !== 'quote_card') {
    throw new ManifestBuildError('COMPOSITION_UNSUPPORTED', `design-code.v2 — только для quote_card (получено ${compositionType})`);
  }
  const primaryFont = spec.fonts[0];
  if (!primaryFont || !isAllowedFont(primaryFont)) {
    throw new ManifestBuildError('TEMPLATE_INVALID', 'Не задан допустимый шрифт шаблона');
  }
  const storyboardContent = new Map<string, string>();
  for (const slot of storyboard.slots) storyboardContent.set(slot.slot_id, slot.content ?? '');
  const specSlotById = new Map(spec.slots.map((slot) => [slot.id, slot]));

  let elapsed = 0;
  const scenes: RenderManifestV2Scene[] = [];
  for (const scene of spec.composition.scenes) {
    const startSec = round3(elapsed);
    elapsed += scene.duration_sec;
    const plateForScene = scene.background.type === 'media' ? { ...DESIGN_CODE_V1.plate } : null;
    let textColor: string | null;
    if (scene.background.type === 'color') {
      textColor = resolveTextColor(scene.background.color, spec.colorPalette);
    } else {
      textColor = resolveMediaTextColor(spec.colorPalette, DESIGN_CODE_V1.plate);
    }
    if (textColor === null) {
      throw new ManifestBuildError(
        'TEMPLATE_INVALID',
        `Сцена ${scene.ordinal}: палитра не даёт контраст ≥${DESIGN_CODE_V1.contrastMin}:1 к фону/подложке`,
        scene.ordinal,
      );
    }
    const media: RenderManifestV2Media[] = [...scene.media]
      .sort((a, b) => a.order - b.order)
      .map((ref) => {
        const asset = input.assets.get(ref.asset_id);
        if (!asset) {
          throw new ManifestBuildError('TEMPLATE_MEDIA_UNAVAILABLE', `Сцена ${scene.ordinal}: медиа ${ref.asset_id} недоступно`, scene.ordinal, undefined, ref.asset_id);
        }
        const result: RenderManifestV2Media = {
          asset_id: ref.asset_id,
          kind: asset.kind,
          checksum: ref.checksum,
          order: ref.order,
          mute: true,
          fit: ref.fit,
          position: ref.position,
        };
        if (ref.in_sec !== undefined) result.in_sec = ref.in_sec;
        if (ref.out_sec !== undefined) result.out_sec = ref.out_sec;
        return result;
      });

    const text: RenderManifestV2Text[] = [];
    for (const compSlot of scene.text) {
      const contentRaw = storyboardContent.get(compSlot.slot_id);
      const content = (contentRaw ?? '').trim();
      const specSlot = specSlotById.get(compSlot.slot_id);
      if (content.length === 0) {
        if (specSlot?.required) {
          throw new ManifestBuildError(
            'TEMPLATE_INCOMPATIBLE',
            `Сцена ${scene.ordinal}: не заполнен обязательный слот ${compSlot.slot_id}`,
            scene.ordinal,
            compSlot.slot_id,
          );
        }
        continue;
      }
      const maxChars = specSlot?.maxChars;
      if (maxChars !== undefined && content.length > maxChars) {
        throw new ManifestBuildError(
          'TEXT_OVERFLOW',
          `Сцена ${scene.ordinal}: текст слота ${compSlot.slot_id} длиннее ${maxChars} символов`,
          scene.ordinal,
          compSlot.slot_id,
        );
      }
      const zone = getTextZoneSpec(compSlot.role, designCodeVersion, compositionType);
      if (!zone) {
        throw new ManifestBuildError(
          'COMPOSITION_UNSUPPORTED',
          `Сцена ${scene.ordinal}, слот ${compSlot.slot_id}: роль ${compSlot.role} недоступна в ${designCodeVersion}`,
          scene.ordinal,
          compSlot.slot_id,
        );
      }
      const maxLines = Math.min(zone.maxLines, compSlot.max_lines ?? zone.maxLines);
      const layout = layoutText({
        text: content,
        role: compSlot.role,
        fontFamily: primaryFont,
        maxLines,
        plate: scene.background.type === 'media',
        designCodeVersion,
        compositionType,
      });
      if (layout.unsupportedGlyphs.length > 0) {
        throw new ManifestBuildError(
          'TEMPLATE_INVALID',
          `Сцена ${scene.ordinal}, слот ${compSlot.slot_id}: символы без глифов в шрифте ${primaryFont}`,
          scene.ordinal,
          compSlot.slot_id,
        );
      }
      if (!layout.fits) {
        throw new ManifestBuildError(
          'TEXT_OVERFLOW',
          `Сцена ${scene.ordinal}, слот ${compSlot.slot_id}: текст не помещается в зону ${compSlot.role} при минимальном шрифте ${layout.fontSizePx}px`,
          scene.ordinal,
          compSlot.slot_id,
        );
      }
      text.push({
        slot_id: compSlot.slot_id,
        role: compSlot.role,
        content,
        max_lines: maxLines,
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
        color: textColor,
        plate: plateForScene,
      });
    }

    const manifestScene: RenderManifestV2Scene = {
      ordinal: scene.ordinal,
      start_sec: startSec,
      duration_sec: round3(scene.duration_sec),
      transition: scene.transition,
      transition_duration_sec: round3(scene.transition_duration_sec),
      background:
        scene.background.type === 'color'
          ? { type: 'color', color: scene.background.color }
          : { type: 'media' },
      media,
      text,
    };
    if (scene.ken_burns !== undefined) manifestScene.ken_burns = { ...scene.ken_burns };
    scenes.push(manifestScene);
  }

  const base: Omit<RenderManifestV2, 'checksum'> = {
    schema_version: RENDER_MANIFEST_V2_SCHEMA_VERSION,
    draft_version_id: input.draftVersionId,
    job_id: input.jobId,
    engine: 'remotion',
    composition_type: compositionType,
    template: {
      id: spec.id,
      version: spec.version,
      title: spec.title,
      scene_count: spec.sceneCount,
      duration_sec: spec.durationSec,
    },
    bundle_version: RENDERER_BUNDLE_VERSION,
    design_code_version: designCodeVersion,
    output: {
      aspect_ratio: '9:16',
      width: 1080,
      height: 1920,
      fps: 30,
      max_duration_sec: 30,
      video_codec: 'h264',
    },
    safe_zones: {
      top_px: DESIGN_CODE_V1.safeZones.top,
      bottom_px: DESIGN_CODE_V1.safeZones.bottom,
      side_px: DESIGN_CODE_V1.safeZones.side,
    },
    timing_source: 'template',
    fonts: spec.fonts.slice(0, DESIGN_CODE_V1.maxFontsPerVideo),
    color_palette: spec.colorPalette.slice(0, DESIGN_CODE_V1.paletteMaxColors),
    scenes,
    music: input.music,
    variants: { without_music: true, with_music: input.music !== null },
    allowed_operations: [...RENDER_MANIFEST_V2_ALLOWED_OPERATIONS],
  };
  const checksum = createHash('sha256').update(canonicalJson(base)).digest('hex');
  return { ...base, checksum };
}

// =====================================================================
// Media-RAG (ADR-025): RenderManifest v3 из storyboard.v3 + замороженного шаблона.
// =====================================================================

export interface BuildRenderManifestV3Input {
  draftVersionId: string;
  jobId: string;
  spec: TemplateSpec;
  storyboard: StoryboardV3;
}

/**
 * Собирает неизменяемый RenderManifest v3 только кодом из валидированного
 * storyboard.v3. Видео — целиком (без in/out/trim), аудио — 0/1 дорожка с
 * start_sec; модель/пользователь не задают пути/URL/команды/фильтры.
 */
export function buildRenderManifestV3(input: BuildRenderManifestV3Input): RenderManifestV3 {
  const { spec, storyboard } = input;
  if (!isCompositionType(spec.composition_type)) {
    throw new ManifestBuildError('COMPOSITION_UNSUPPORTED', 'У версии шаблона нет composition_type 4 типов');
  }
  const compositionType: CompositionType = spec.composition_type;
  const designCodeVersion: DesignCodeVersion = isDesignCodeVersion(spec.design_code_version)
    ? spec.design_code_version
    : DESIGN_CODE_VERSION;
  if (spec.design_code_version !== undefined && !isDesignCodeVersion(spec.design_code_version)) {
    throw new ManifestBuildError('TEMPLATE_INVALID', `Неподдерживаемая версия дизайн-кода: ${String(spec.design_code_version)}`);
  }
  if (spec.storyboard_mode !== 'llm_tools') {
    throw new ManifestBuildError('TEMPLATE_STORYBOARD_MODE_UNSUPPORTED', 'Версия шаблона не поддерживает storyboard_mode=llm_tools');
  }
  const primaryFont = spec.fonts[0];
  if (!primaryFont || !isAllowedFont(primaryFont)) {
    throw new ManifestBuildError('TEMPLATE_INVALID', 'Не задан допустимый шрифт шаблона');
  }
  const specSlotById = new Map(spec.slots.map((slot) => [slot.id, slot]));
  const scenes: RenderManifestV3Scene[] = [];
  for (const scene of storyboard.scenes) {
    const hasMedia = scene.media.length > 0;
    const backgroundColor = spec.colorPalette[0] ?? '#111111';
    const background: RenderManifestV3Scene['background'] = hasMedia
      ? { type: 'media' }
      : { type: 'color', color: backgroundColor };
    const textColor = hasMedia
      ? resolveMediaTextColor(spec.colorPalette, DESIGN_CODE_V1.plate)
      : resolveTextColor(backgroundColor, spec.colorPalette);
    if (textColor === null) {
      throw new ManifestBuildError(
        'TEMPLATE_INVALID',
        `Сцена ${scene.ordinal}: палитра не даёт контраст ≥${DESIGN_CODE_V1.contrastMin}:1 к фону/подложке`,
        scene.ordinal,
      );
    }
    const plateForScene = hasMedia ? { ...DESIGN_CODE_V1.plate } : null;
    const media: RenderManifestV3Media[] = scene.media.map((item, index) => ({
      asset_id: item.asset_id,
      kind: item.kind,
      checksum: item.checksum,
      duration_sec: item.duration_sec,
      order: index + 1,
      mute: true,
      fit: 'cover',
      position: 'center',
    }));
    const text: RenderManifestV2Text[] = [];
    for (const textRef of scene.text) {
      const content = textRef.content.trim();
      if (content.length === 0) continue;
      const specSlot = specSlotById.get(textRef.slot_id);
      const maxChars = specSlot?.maxChars;
      if (maxChars !== undefined && content.length > maxChars) {
        throw new ManifestBuildError(
          'TEXT_OVERFLOW',
          `Сцена ${scene.ordinal}: текст слота ${textRef.slot_id} длиннее ${maxChars} символов`,
          scene.ordinal,
          textRef.slot_id,
        );
      }
      const zone = getTextZoneSpec(textRef.role, designCodeVersion, compositionType);
      if (!zone) {
        throw new ManifestBuildError(
          'COMPOSITION_UNSUPPORTED',
          `Сцена ${scene.ordinal}, слот ${textRef.slot_id}: роль ${textRef.role} недоступна в ${designCodeVersion}`,
          scene.ordinal,
          textRef.slot_id,
        );
      }
      const layout = layoutText({
        text: content,
        role: textRef.role,
        fontFamily: primaryFont,
        maxLines: zone.maxLines,
        plate: hasMedia,
        designCodeVersion,
        compositionType,
      });
      if (layout.unsupportedGlyphs.length > 0) {
        throw new ManifestBuildError(
          'TEMPLATE_INVALID',
          `Сцена ${scene.ordinal}, слот ${textRef.slot_id}: символы без глифов в шрифте ${primaryFont}`,
          scene.ordinal,
          textRef.slot_id,
        );
      }
      if (!layout.fits) {
        throw new ManifestBuildError(
          'TEXT_OVERFLOW',
          `Сцена ${scene.ordinal}, слот ${textRef.slot_id}: текст не помещается в зону ${textRef.role}`,
          scene.ordinal,
          textRef.slot_id,
        );
      }
      text.push({
        slot_id: textRef.slot_id,
        role: textRef.role,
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
        color: textColor,
        plate: plateForScene,
      });
    }
    scenes.push({
      ordinal: scene.ordinal,
      start_sec: round3(scene.start_sec),
      duration_sec: round3(scene.duration_sec),
      transition: scene.transition,
      transition_duration_sec: round3(scene.transition_duration_sec),
      background,
      media,
      text,
      timing_source: 'model',
    });
  }
  const audio: RenderManifestV3Audio | null = storyboard.audio
    ? {
        asset_id: storyboard.audio.asset_id,
        checksum: storyboard.audio.checksum,
        start_sec: round3(storyboard.audio.start_sec),
        duration_sec: storyboard.audio.duration_sec,
      }
    : null;
  const durationRange = spec.duration_range ?? { min_sec: 1, max_sec: storyboard.total_duration_sec };
  const base: Omit<RenderManifestV3, 'checksum'> = {
    schema_version: RENDER_MANIFEST_V3_SCHEMA_VERSION,
    draft_version_id: input.draftVersionId,
    job_id: input.jobId,
    engine: 'remotion',
    storyboard_engine: 'llm_tools',
    composition_type: compositionType,
    template: {
      id: spec.id,
      version: spec.version,
      title: spec.title,
      scene_count: scenes.length,
      duration_sec: round3(storyboard.total_duration_sec),
      duration_range: durationRange,
    },
    bundle_version: RENDERER_BUNDLE_VERSION,
    design_code_version: designCodeVersion,
    output: {
      aspect_ratio: '9:16',
      width: 1080,
      height: 1920,
      fps: 30,
      max_duration_sec: 30,
      video_codec: 'h264',
    },
    safe_zones: {
      top_px: DESIGN_CODE_V1.safeZones.top,
      bottom_px: DESIGN_CODE_V1.safeZones.bottom,
      side_px: DESIGN_CODE_V1.safeZones.side,
    },
    timing_source: 'model',
    fonts: spec.fonts.slice(0, DESIGN_CODE_V1.maxFontsPerVideo),
    color_palette: spec.colorPalette.slice(0, DESIGN_CODE_V1.paletteMaxColors),
    scenes,
    audio,
    variants: { without_music: true, with_music: audio !== null },
    allowed_operations: [...RENDER_MANIFEST_V2_ALLOWED_OPERATIONS],
  };
  const checksum = createHash('sha256').update(canonicalJson(base)).digest('hex');
  return { ...base, checksum };
}

/** Выбор движка по версии манифеста (TZ §6.2): v1→ffmpeg, v2/v3→Remotion, иначе null. */
export function renderEngineForManifest(manifest: unknown): 'ffmpeg' | 'remotion' | null {
  if (!isRecord(manifest)) return null;
  if (manifest.schema_version === RENDER_MANIFEST_SCHEMA_VERSION) return 'ffmpeg';
  if (manifest.schema_version === RENDER_MANIFEST_V2_SCHEMA_VERSION) return 'remotion';
  if (manifest.schema_version === RENDER_MANIFEST_V3_SCHEMA_VERSION) return 'remotion';
  return null;
}

export interface RenderManifestV2Issue {
  code: string;
  message: string;
  scene_ordinal?: number;
  slot_id?: string;
  asset_id?: string;
}

export interface RenderManifestV2Validation {
  ok: boolean;
  issues: RenderManifestV2Issue[];
}

const FORBIDDEN_MANIFEST_KEYS = new Set([
  'command',
  'commands',
  'args',
  'argv',
  'exec',
  'shell',
  'filter',
  'filters',
  'url',
  'href',
  'src',
  'code',
  'jsx',
  'html',
  'css',
  'script',
]);

function containsForbiddenKey(value: unknown, path = ''): string | null {
  if (Array.isArray(value)) {
    for (const [index, item] of value.entries()) {
      const found = containsForbiddenKey(item, `${path}[${index}]`);
      if (found) return found;
    }
    return null;
  }
  if (!isRecord(value)) return null;
  for (const [key, child] of Object.entries(value)) {
    if (FORBIDDEN_MANIFEST_KEYS.has(key.toLowerCase())) return path ? `${path}.${key}` : key;
    const found = containsForbiddenKey(child, path ? `${path}.${key}` : key);
    if (found) return found;
  }
  return null;
}

/**
 * Повторная проверка RenderManifest v2 (API до очереди и worker): версия/движок,
 * сцены/длительности/переходы, слоты/раскладка/контраст, медиа/checksum/mute,
 * allowlist операций, отсутствие внешних URL/команд/произвольных фильтров,
 * checksum по каноническому JSON.
 */
export function validateRenderManifestV2(manifest: unknown): RenderManifestV2Validation {
  const issues: RenderManifestV2Issue[] = [];
  const fail = (code: string, message: string, context: Partial<RenderManifestV2Issue> = {}): void => {
    issues.push({ code, message, ...context });
  };
  if (!isRecord(manifest)) {
    fail('MANIFEST_INVALID', 'Manifest не является объектом');
    return { ok: false, issues };
  }
  if (manifest.schema_version !== RENDER_MANIFEST_V2_SCHEMA_VERSION) {
    fail('MANIFEST_INVALID', `Ожидается schema_version=${RENDER_MANIFEST_V2_SCHEMA_VERSION}`);
    return { ok: false, issues };
  }
  const forbidden = containsForbiddenKey(manifest);
  if (forbidden) fail('MANIFEST_INVALID', `Запрещённое поле/операция в манифесте: ${forbidden}`);
  if (manifest.engine !== 'remotion') fail('MANIFEST_INVALID', 'engine должен быть remotion');
  if (!isCompositionType(manifest.composition_type)) {
    fail('COMPOSITION_UNSUPPORTED', `Неизвестный composition_type: ${String(manifest.composition_type)}`);
    return { ok: false, issues };
  }
  const compositionType: CompositionType = manifest.composition_type;
  if (!isDesignCodeVersion(manifest.design_code_version)) {
    fail('MANIFEST_INVALID', 'design_code_version должен быть design-code.v1, design-code.v2, design-code.v3 или design-code.v4');
  }
  const designCodeVersion: DesignCodeVersion = isDesignCodeVersion(manifest.design_code_version)
    ? manifest.design_code_version
    : DESIGN_CODE_VERSION;
  if (designCodeVersion === DESIGN_CODE_V2_VERSION && compositionType !== 'quote_card') {
    fail('COMPOSITION_UNSUPPORTED', `design-code.v2 — только для quote_card (получено ${compositionType})`);
  }
  if (typeof manifest.bundle_version !== 'string' || manifest.bundle_version.length === 0) {
    fail('MANIFEST_INVALID', 'bundle_version обязателен');
  }
  if (manifest.timing_source !== 'template') fail('MANIFEST_INVALID', 'timing_source должен быть template');
  if (typeof manifest.draft_version_id !== 'string' || manifest.draft_version_id.length === 0) {
    fail('MANIFEST_INVALID', 'draft_version_id обязателен');
  }
  if (typeof manifest.job_id !== 'string' || manifest.job_id.length === 0) fail('MANIFEST_INVALID', 'job_id обязателен');
  if (!isRecord(manifest.template)) {
    fail('MANIFEST_INVALID', 'template обязателен');
  } else {
    if (typeof manifest.template.id !== 'string' || typeof manifest.template.version !== 'string' || typeof manifest.template.title !== 'string') {
      fail('MANIFEST_INVALID', 'template.id/version/title обязательны');
    }
    if (!Number.isInteger(manifest.template.scene_count) || !Number.isFinite(manifest.template.duration_sec)) {
      fail('MANIFEST_INVALID', 'template.scene_count/duration_sec обязательны');
    }
  }
  if (!isRecord(manifest.output)) {
    fail('MANIFEST_INVALID', 'output обязателен');
  } else {
    const o = manifest.output;
    if (o.aspect_ratio !== '9:16' || o.width !== 1080 || o.height !== 1920 || o.fps !== 30 || o.video_codec !== 'h264' || o.max_duration_sec !== 30) {
      fail('MANIFEST_INVALID', 'output не соответствует 9:16 1080×1920 30 fps H.264 ≤30с');
    }
  }
  if (!isRecord(manifest.safe_zones)) {
    fail('MANIFEST_INVALID', 'safe_zones обязательны');
  } else {
    const z = manifest.safe_zones;
    if (z.top_px !== DESIGN_CODE_V1.safeZones.top || z.bottom_px !== DESIGN_CODE_V1.safeZones.bottom || z.side_px !== DESIGN_CODE_V1.safeZones.side) {
      fail('MANIFEST_INVALID', 'safe_zones не соответствуют design-code.v1');
    }
  }
  if (!Array.isArray(manifest.fonts) || manifest.fonts.length < 1 || manifest.fonts.length > DESIGN_CODE_V1.maxFontsPerVideo) {
    fail('TEMPLATE_INVALID', `fonts: 1–${DESIGN_CODE_V1.maxFontsPerVideo}`);
  } else {
    for (const font of manifest.fonts) {
      if (typeof font !== 'string' || !isAllowedFont(font)) fail('TEMPLATE_INVALID', `Шрифт не в allowlist: ${String(font)}`);
    }
  }
  if (
    !Array.isArray(manifest.color_palette) ||
    manifest.color_palette.length < DESIGN_CODE_V1.paletteMinColors ||
    manifest.color_palette.length > DESIGN_CODE_V1.paletteMaxColors
  ) {
    fail('TEMPLATE_INVALID', `color_palette: ${DESIGN_CODE_V1.paletteMinColors}–${DESIGN_CODE_V1.paletteMaxColors}`);
  } else {
    for (const color of manifest.color_palette) {
      if (!isValidHexColor(color)) fail('TEMPLATE_INVALID', `Некорректный цвет палитры: ${String(color)}`);
    }
  }
  if (
    !Array.isArray(manifest.allowed_operations) ||
    !manifest.allowed_operations.includes('remotion_composition') ||
    manifest.allowed_operations.some(
      (op) => typeof op !== 'string' || !(RENDER_MANIFEST_V2_ALLOWED_OPERATIONS as readonly string[]).includes(op),
    )
  ) {
    fail('MANIFEST_INVALID', 'allowed_operations: только фиксированный allowlist v2');
  }
  const music = manifest.music;
  if (music !== null) {
    if (!isRecord(music)) {
      fail('MANIFEST_INVALID', 'music должен быть объектом или null');
    } else {
      if (typeof music.track_id !== 'string' || typeof music.storage_key !== 'string' || typeof music.checksum !== 'string') {
        fail('MANIFEST_INVALID', 'music: track_id/storage_key/checksum обязательны');
      } else if (/^(https?|file|data|javascript):/i.test(music.storage_key) || music.storage_key.includes('..')) {
        fail('MANIFEST_INVALID', 'music.storage_key должен быть внутренним ключом S3');
      }
    }
  }
  if (!isRecord(manifest.variants) || manifest.variants.without_music !== true) {
    fail('MANIFEST_INVALID', 'variants.without_music должен быть true');
  } else if (manifest.variants.with_music !== (music !== null)) {
    fail('MANIFEST_INVALID', 'variants.with_music не согласован с music');
  }

  if (!Array.isArray(manifest.scenes)) {
    fail('MANIFEST_INVALID', 'scenes: ожидается массив');
    return { ok: false, issues };
  }
  const scenes = manifest.scenes;
  if (scenes.length < DESIGN_CODE_V1.minScenes || scenes.length > DESIGN_CODE_V1.maxScenes) {
    fail('MANIFEST_INVALID', `scenes: ${DESIGN_CODE_V1.minScenes}–${DESIGN_CODE_V1.maxScenes} сцен`);
  }
  let total = 0;
  let expectedStart = 0;
  const uniqueAssetIds = new Set<string>();
  const uniqueKinds = new Set<string>();
  const sceneHasMedia = new Set<number>();
  const sceneHasCta = new Set<number>();
  for (const [index, rawScene] of scenes.entries()) {
    const ordinal = index + 1;
    if (!isRecord(rawScene)) {
      fail('MANIFEST_INVALID', `Сцена ${ordinal}: ожидается объект`, { scene_ordinal: ordinal });
      continue;
    }
    if (rawScene.ordinal !== ordinal) {
      fail('MANIFEST_INVALID', `Сцена ${ordinal}: ordinal должен идти подряд 1..N`, { scene_ordinal: ordinal });
    }
    if (typeof rawScene.start_sec !== 'number' || Math.abs(rawScene.start_sec - expectedStart) > 0.0011) {
      fail('MANIFEST_INVALID', `Сцена ${ordinal}: start_sec не соответствует таймингам`, { scene_ordinal: ordinal });
    }
    const duration = rawScene.duration_sec;
    if (typeof duration !== 'number' || !Number.isFinite(duration) || duration <= 0) {
      fail('MANIFEST_INVALID', `Сцена ${ordinal}: duration_sec должен быть > 0`, { scene_ordinal: ordinal });
    } else {
      total += duration;
      expectedStart += duration;
    }
    const transition = rawScene.transition;
    if (typeof transition !== 'string' || !isTransitionDurationValid(transition as CompositionTransition, Number(rawScene.transition_duration_sec))) {
      fail('MANIFEST_INVALID', `Сцена ${ordinal}: недопустимый переход/длительность`, { scene_ordinal: ordinal });
    }
    const background = rawScene.background;
    let mediaBackground = false;
    let backgroundColor: string | null = null;
    if (!isRecord(background) || (background.type !== 'color' && background.type !== 'media')) {
      fail('MANIFEST_INVALID', `Сцена ${ordinal}: background только color|media`, { scene_ordinal: ordinal });
    } else if (background.type === 'color') {
      if (!isValidHexColor(background.color)) fail('MANIFEST_INVALID', `Сцена ${ordinal}: background.color не #RRGGBB`, { scene_ordinal: ordinal });
      else backgroundColor = background.color;
    } else {
      mediaBackground = true;
    }
    if (!Array.isArray(rawScene.media)) {
      fail('MANIFEST_INVALID', `Сцена ${ordinal}: media обязателен (массив)`, { scene_ordinal: ordinal });
    } else {
      if (rawScene.media.length > 0) sceneHasMedia.add(ordinal);
      const orders = new Set<number>();
      for (const rawMedia of rawScene.media) {
        if (!isRecord(rawMedia)) {
          fail('MANIFEST_INVALID', `Сцена ${ordinal}: media-элемент должен быть объектом`, { scene_ordinal: ordinal });
          continue;
        }
        const assetId = typeof rawMedia.asset_id === 'string' ? rawMedia.asset_id : '';
        const context = { scene_ordinal: ordinal, ...(assetId ? { asset_id: assetId } : {}) };
        if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(assetId)) {
          fail('MANIFEST_INVALID', `Сцена ${ordinal}: asset_id должен быть UUID`, context);
        }
        if (typeof rawMedia.checksum !== 'string' || !/^[0-9a-f]{64}$/.test(rawMedia.checksum)) {
          fail('MANIFEST_INVALID', `Сцена ${ordinal}: checksum ассета должен быть SHA-256 hex`, context);
        }
        if (!Number.isInteger(rawMedia.order) || (rawMedia.order as number) < 1 || orders.has(rawMedia.order as number)) {
          fail('MANIFEST_INVALID', `Сцена ${ordinal}: order должен быть уникальным целым ≥1`, context);
        } else {
          orders.add(rawMedia.order as number);
        }
        if (rawMedia.mute !== true) {
          fail('TEMPLATE_AUDIO_UNSUPPORTED', `Сцена ${ordinal}: медиа должно быть mute=true`, context);
        }
        if (!isTemplateMediaKindValue(rawMedia.kind)) {
          fail('TEMPLATE_MEDIA_UNSUPPORTED', `Сцена ${ordinal}: неизвестный kind медиа`, context);
        } else {
          uniqueKinds.add(rawMedia.kind);
          if (!COMPOSITION_TYPE_MEDIA_RULES[compositionType].allowedKinds.includes(rawMedia.kind)) {
            fail('TEMPLATE_MEDIA_UNSUPPORTED', `Сцена ${ordinal}: kind=${rawMedia.kind} недопустим для ${compositionType}`, context);
          }
        }
        if (/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(assetId)) {
          uniqueAssetIds.add(assetId);
        }
        if (rawMedia.fit !== 'cover' && rawMedia.fit !== 'contain') fail('MANIFEST_INVALID', `Сцена ${ordinal}: fit только cover|contain`, context);
        if (rawMedia.position !== 'center' && rawMedia.position !== 'top' && rawMedia.position !== 'bottom') {
          fail('MANIFEST_INVALID', `Сцена ${ordinal}: position только center|top|bottom`, context);
        }
        if (rawMedia.in_sec !== undefined && (typeof rawMedia.in_sec !== 'number' || !Number.isFinite(rawMedia.in_sec) || rawMedia.in_sec < 0)) {
          fail('MANIFEST_INVALID', `Сцена ${ordinal}: in_sec ≥ 0`, context);
        }
        if (rawMedia.out_sec !== undefined && (typeof rawMedia.out_sec !== 'number' || !Number.isFinite(rawMedia.out_sec) || rawMedia.out_sec < 0)) {
          fail('MANIFEST_INVALID', `Сцена ${ordinal}: out_sec ≥ 0`, context);
        }
        if (
          typeof rawMedia.in_sec === 'number' &&
          typeof rawMedia.out_sec === 'number' &&
          rawMedia.out_sec <= rawMedia.in_sec
        ) {
          fail('MANIFEST_INVALID', `Сцена ${ordinal}: out_sec должен быть больше in_sec`, context);
        }
      }
      if (mediaBackground && rawScene.media.length === 0) {
        fail('TEMPLATE_MEDIA_REQUIRED', `Сцена ${ordinal}: background=media без медиа`, { scene_ordinal: ordinal });
      }
    }
    if (!Array.isArray(rawScene.text)) {
      fail('MANIFEST_INVALID', `Сцена ${ordinal}: text должен быть массивом (пустой — если все слоты опциональны и пусты)`, {
        scene_ordinal: ordinal,
      });
      continue;
    }
    const allowedRoles = new Set<string>(compositionRoleAllowlistFor(compositionType, designCodeVersion));
    for (const rawText of rawScene.text) {
      if (!isRecord(rawText)) {
        fail('MANIFEST_INVALID', `Сцена ${ordinal}: text-элемент должен быть объектом`, { scene_ordinal: ordinal });
        continue;
      }
      const slotId = typeof rawText.slot_id === 'string' ? rawText.slot_id : '';
      const context = { scene_ordinal: ordinal, ...(slotId ? { slot_id: slotId } : {}) };
      if (!slotId) fail('MANIFEST_INVALID', `Сцена ${ordinal}: slot_id обязателен`, context);
      if (typeof rawText.role !== 'string' || !allowedRoles.has(rawText.role)) {
        fail('MANIFEST_INVALID', `Сцена ${ordinal}, слот ${slotId}: роль недопустима`, context);
        continue;
      }
      const role = rawText.role as CompositionSlotRole;
      if (role === 'cta') sceneHasCta.add(ordinal);
      const zone = getTextZoneSpec(role, designCodeVersion, compositionType);
      if (!zone) {
        fail('MANIFEST_INVALID', `Сцена ${ordinal}, слот ${slotId}: роль ${role} недоступна в ${designCodeVersion}`, context);
        continue;
      }
      const maxLines = rawText.max_lines;
      if (!Number.isInteger(maxLines) || (maxLines as number) < 1 || (maxLines as number) > zone.maxLines) {
        fail('MANIFEST_INVALID', `Сцена ${ordinal}, слот ${slotId}: max_lines вне зоны`, context);
      }
      if (typeof rawText.content !== 'string' || rawText.content.length === 0) {
        fail('MANIFEST_INVALID', `Сцена ${ordinal}, слот ${slotId}: content обязателен`, context);
      }
      if (!isValidHexColor(rawText.color)) {
        fail('MANIFEST_INVALID', `Сцена ${ordinal}, слот ${slotId}: color должен быть #RRGGBB`, context);
      } else if (backgroundColor) {
        if (contrastRatio(rawText.color, backgroundColor) < DESIGN_CODE_V1.contrastMin - 1e-9) {
          fail('MANIFEST_INVALID', `Сцена ${ordinal}, слот ${slotId}: контраст к фону ниже ${DESIGN_CODE_V1.contrastMin}:1`, context);
        }
      } else if (mediaBackground) {
        const plate = rawText.plate;
        if (!isRecord(plate) || !isValidHexColor(plate.color) || typeof plate.opacity !== 'number') {
          fail('MANIFEST_INVALID', `Сцена ${ordinal}, слот ${slotId}: для медиа-фона нужна подложка`, context);
        } else if (isValidHexColor(rawText.color)) {
          const worst = plateWorstCaseBackground({ color: plate.color, opacity: plate.opacity });
          if (contrastRatio(rawText.color, worst) < DESIGN_CODE_V1.contrastMin - 1e-9) {
            fail('MANIFEST_INVALID', `Сцена ${ordinal}, слот ${slotId}: контраст к подложке ниже ${DESIGN_CODE_V1.contrastMin}:1`, context);
          }
        }
      }
      const layout = rawText.layout;
      if (!isRecord(layout)) {
        fail('MANIFEST_INVALID', `Сцена ${ordinal}, слот ${slotId}: layout обязателен`, context);
        continue;
      }
      if (layout.fits !== true) {
        fail('TEXT_OVERFLOW', `Сцена ${ordinal}, слот ${slotId}: раскладка не помещается`, context);
      }
      if (!Array.isArray(layout.lines) || layout.lines.some((line) => typeof line !== 'string')) {
        fail('MANIFEST_INVALID', `Сцена ${ordinal}, слот ${slotId}: layout.lines обязателен`, context);
      } else if (Number.isInteger(maxLines) && layout.lines.length > (maxLines as number)) {
        fail('TEXT_OVERFLOW', `Сцена ${ordinal}, слот ${slotId}: строк больше max_lines`, context);
      }
      if (typeof layout.font_family !== 'string' || !isAllowedFont(layout.font_family)) {
        fail('TEMPLATE_INVALID', `Сцена ${ordinal}, слот ${slotId}: шрифт вне allowlist`, context);
      }
      if (
        typeof layout.font_size_px !== 'number' ||
        layout.font_size_px < zone.fontSizeLowerBoundPx ||
        layout.font_size_px > zone.fontSizeMaxPx
      ) {
        fail('TEMPLATE_INVALID', `Сцена ${ordinal}, слот ${slotId}: размер шрифта вне диапазона роли`, context);
      }
      if (
        typeof layout.line_height !== 'number' ||
        typeof layout.block_height_px !== 'number' ||
        typeof layout.font_weight !== 'number'
      ) {
        fail('MANIFEST_INVALID', `Сцена ${ordinal}, слот ${slotId}: layout-метрики обязательны`, context);
      }
      // Повторная нормативная раскладка той же версии дизайн-кода (v1/v2):
      // манифест не может протащить «подрезанные» lines/подменённую версию.
      if (
        typeof rawText.content === 'string' &&
        typeof layout.font_family === 'string' &&
        isAllowedFont(layout.font_family) &&
        Number.isInteger(maxLines)
      ) {
        const recomputed = layoutText({
          text: rawText.content,
          role,
          fontFamily: layout.font_family,
          fontWeight: typeof layout.font_weight === 'number' ? layout.font_weight : undefined,
          maxLines: maxLines as number,
          plate: mediaBackground,
          designCodeVersion,
          compositionType,
        });
        if (!recomputed.fits || recomputed.unsupportedGlyphs.length > 0) {
          fail(
            recomputed.unsupportedGlyphs.length > 0 ? 'TEMPLATE_INVALID' : 'TEXT_OVERFLOW',
            `Сцена ${ordinal}, слот ${slotId}: раскладка не помещается в зону ${role} (${designCodeVersion})`,
            context,
          );
        } else if (
          Array.isArray(layout.lines) &&
          recomputed.lines.length !== layout.lines.length
        ) {
          fail(
            'MANIFEST_INVALID',
            `Сцена ${ordinal}, слот ${slotId}: layout.lines не совпадает с раскладкой ${designCodeVersion}`,
            context,
          );
        }
        if (role === 'list') {
          const list = layout.list;
          if (
            !isRecord(list) ||
            !Array.isArray(list.items) ||
            list.items.length < 1 ||
            list.items.length > LIST_SPEC.maxItems ||
            typeof list.hanging_indent_px !== 'number' ||
            list.hanging_indent_px < LIST_SPEC.hangingIndentPx ||
            !recomputed.list ||
            list.hanging_indent_px !== recomputed.list.hangingIndentPx
          ) {
            fail(
              'MANIFEST_INVALID',
              `Сцена ${ordinal}, слот ${slotId}: list-раскладка должна содержать 1–5 пунктов и отступ не меньше 48 px, совпадающий с раскладкой`,
              context,
            );
          }
        } else if (layout.list !== undefined) {
          fail('MANIFEST_INVALID', `Сцена ${ordinal}, слот ${slotId}: list-раскладка допустима только для роли list`, context);
        }
      }
    }
    if (rawScene.ken_burns !== undefined) {
      const kb = rawScene.ken_burns;
      if (!isRecord(kb)) {
        fail('MANIFEST_INVALID', `Сцена ${ordinal}: ken_burns должен быть объектом`, { scene_ordinal: ordinal });
      } else {
        const { scale_from: from, scale_to: to, pan_x: panX, pan_y: panY } = kb;
        if (
          typeof from !== 'number' ||
          typeof to !== 'number' ||
          from < KEN_BURNS_LIMITS.minScale ||
          to > KEN_BURNS_LIMITS.maxScale ||
          from > to
        ) {
          fail('MANIFEST_INVALID', `Сцена ${ordinal}: ken_burns.scale вне диапазона/убывает`, { scene_ordinal: ordinal });
        }
        if (panX !== undefined && (typeof panX !== 'number' || Math.abs(panX) > KEN_BURNS_LIMITS.maxPan)) {
          fail('MANIFEST_INVALID', `Сцена ${ordinal}: ken_burns.pan_x вне диапазона`, { scene_ordinal: ordinal });
        }
        if (panY !== undefined && (typeof panY !== 'number' || Math.abs(panY) > KEN_BURNS_LIMITS.maxPan)) {
          fail('MANIFEST_INVALID', `Сцена ${ordinal}: ken_burns.pan_y вне диапазона`, { scene_ordinal: ordinal });
        }
      }
    }
  }
  // Медиа-правила типа: сцены без медиа только CTA/цветной фон (quote_card — можно),
  // количество уникальных ассетов и обязательные kind (авторское видео/мем).
  const mediaRule = COMPOSITION_TYPE_MEDIA_RULES[compositionType];
  if (compositionType !== 'quote_card' && Array.isArray(manifest.scenes)) {
    for (const index of manifest.scenes.keys()) {
      const ordinal = index + 1;
      if (!sceneHasMedia.has(ordinal) && !sceneHasCta.has(ordinal)) {
        fail('TEMPLATE_MEDIA_REQUIRED', `Сцена ${ordinal}: для ${compositionType} нужен медиа-ассет (цветной фон допустим только у CTA-сцены)`, {
          scene_ordinal: ordinal,
        });
      }
    }
  }
  if (uniqueAssetIds.size < mediaRule.minUniqueAssets || uniqueAssetIds.size > mediaRule.maxUniqueAssets) {
    fail(
      uniqueAssetIds.size < mediaRule.minUniqueAssets ? 'TEMPLATE_MEDIA_REQUIRED' : 'TEMPLATE_INVALID',
      `Для ${compositionType} нужно ${mediaRule.minUniqueAssets}–${mediaRule.maxUniqueAssets} уникальных медиа (сейчас ${uniqueAssetIds.size})`,
    );
  }
  if (mediaRule.requiresAuthorVideo && !uniqueKinds.has('author_video')) {
    fail('TEMPLATE_MEDIA_REQUIRED', `Для ${compositionType} нужно авторское видео (author_video)`);
  }
  if (mediaRule.requiresMeme && !uniqueKinds.has('meme')) {
    fail('TEMPLATE_MEDIA_REQUIRED', `Для ${compositionType} нужен хотя бы один мем (meme)`);
  }
  if (total > DESIGN_CODE_V1.maxDurationSec + 0.001) {
    fail('MANIFEST_INVALID', `Сумма сцен превышает ${DESIGN_CODE_V1.maxDurationSec}с`);
  }
  if (
    isRecord(manifest.template) &&
    Array.isArray(manifest.scenes) &&
    (manifest.template.scene_count !== manifest.scenes.length || Math.abs(Number(manifest.template.duration_sec) - total) > 0.0011)
  ) {
    fail('MANIFEST_INVALID', 'template.scene_count/duration_sec не согласованы со сценами');
  }
  const checksum = manifest.checksum;
  if (typeof checksum !== 'string' || !/^[0-9a-f]{64}$/.test(checksum)) {
    fail('MANIFEST_INVALID', 'checksum должен быть SHA-256 hex');
  } else {
    const { checksum: _ignored, ...base } = manifest;
    void _ignored;
    const expected = createHash('sha256').update(canonicalJson(base)).digest('hex');
    if (expected !== checksum) fail('MANIFEST_INVALID', 'checksum не совпадает с каноническим JSON');
  }
  return { ok: issues.length === 0, issues };
}

export interface RenderManifestV3Validation {
  ok: boolean;
  issues: RenderManifestV2Issue[];
}

/** Повторная проверка RenderManifest v3 (API и worker): без trim, ≤30, аудио 0/1. */
export function validateRenderManifestV3(manifest: unknown): RenderManifestV3Validation {
  const issues: RenderManifestV2Issue[] = [];
  const fail = (code: string, message: string, context: Partial<RenderManifestV2Issue> = {}): void => {
    issues.push({ code, message, ...context });
  };
  if (!isRecord(manifest)) return { ok: false, issues: [{ code: 'MANIFEST_INVALID', message: 'RenderManifest v3 должен быть объектом' }] };
  if (manifest.schema_version !== RENDER_MANIFEST_V3_SCHEMA_VERSION) {
    fail('MANIFEST_INVALID', `Ожидается schema_version=${RENDER_MANIFEST_V3_SCHEMA_VERSION}`);
    return { ok: false, issues };
  }
  if (manifest.engine !== 'remotion' || manifest.storyboard_engine !== 'llm_tools') {
    fail('MANIFEST_INVALID', 'RenderManifest v3 поддерживает только engine=remotion/storyboard_engine=llm_tools');
  }
  if (!Array.isArray(manifest.scenes) || manifest.scenes.length < 1 || manifest.scenes.length > 6) {
    fail('MANIFEST_INVALID', 'RenderManifest v3: сцены 1–6');
    return { ok: false, issues };
  }
  let total = 0;
  let previousEnd = 0;
  let sequence = 0;
  for (const rawScene of manifest.scenes) {
    if (!isRecord(rawScene)) {
      fail('MANIFEST_INVALID', 'RenderManifest v3: сцена должна быть объектом');
      continue;
    }
    sequence += 1;
    const ordinal = Number(rawScene.ordinal);
    const start = Number(rawScene.start_sec);
    const duration = Number(rawScene.duration_sec);
    const transition = rawScene.transition;
    const transitionDuration = Number(rawScene.transition_duration_sec);
    if (!Number.isInteger(ordinal) || ordinal <= 0) fail('MANIFEST_INVALID', 'RenderManifest v3: неверный ordinal сцены');
    if (!Number.isFinite(start) || !Number.isFinite(duration) || duration <= 0) {
      fail('MANIFEST_INVALID', 'RenderManifest v3: неверные тайминги сцены', { scene_ordinal: ordinal });
    }
    if (Number.isFinite(start) && Math.abs(start - previousEnd) > 0.0011) {
      fail('STORYBOARD_TIMING_INVALID', 'RenderManifest v3: сцены не непрерывны', { scene_ordinal: ordinal });
    }
    if (typeof transition !== 'string' || !['cut', 'fade', 'slide', 'wipe', 'zoom'].includes(transition)) {
      fail('MANIFEST_INVALID', 'RenderManifest v3: недопустимый переход', { scene_ordinal: ordinal });
    }
    if (!Number.isFinite(transitionDuration) || transitionDuration < 0) {
      fail('MANIFEST_INVALID', 'RenderManifest v3: неверная длительность перехода', { scene_ordinal: ordinal });
    }
    const media = Array.isArray(rawScene.media) ? rawScene.media : [];
    for (const rawMedia of media) {
      if (!isRecord(rawMedia)) continue;
      if ('in_sec' in rawMedia || 'out_sec' in rawMedia || 'speed' in rawMedia) {
        fail('STORYBOARD_VIDEO_TRIM_FORBIDDEN', 'RenderManifest v3 не допускает trim/in/out/скорость видео', {
          scene_ordinal: ordinal,
          asset_id: typeof rawMedia.asset_id === 'string' ? rawMedia.asset_id : undefined,
        });
      }
      if (typeof rawMedia.asset_id !== 'string' || typeof rawMedia.checksum !== 'string' || !/^[0-9a-f]{64}$/.test(rawMedia.checksum)) {
        fail('MANIFEST_INVALID', 'RenderManifest v3: медиа без asset_id/checksum', { scene_ordinal: ordinal });
      }
      if (rawMedia.kind === 'video_meme' && !(Number(rawMedia.duration_sec) > 0)) {
        fail('MEDIA_ASSET_DURATION_REQUIRED', 'RenderManifest v3: видео без duration_sec', {
          scene_ordinal: ordinal,
          asset_id: typeof rawMedia.asset_id === 'string' ? rawMedia.asset_id : undefined,
        });
      }
    }
    if (!Array.isArray(rawScene.text)) {
      fail('MANIFEST_INVALID', 'RenderManifest v3: text должен быть массивом', { scene_ordinal: ordinal });
    }
    previousEnd = start + duration;
    total += duration;
  }
  if (total > 30 + 0.001) fail('STORYBOARD_DURATION_EXCEEDED', 'RenderManifest v3: сумма сцен превышает 30с');
  if (sequence !== manifest.scenes.length) fail('MANIFEST_INVALID', 'RenderManifest v3: часть сцен невалидна');
  if (isRecord(manifest.template)) {
    if (manifest.template.scene_count !== manifest.scenes.length) {
      fail('MANIFEST_INVALID', 'RenderManifest v3: template.scene_count не совпадает со сценами');
    }
    if (Math.abs(Number(manifest.template.duration_sec) - total) > 0.0011) {
      fail('MANIFEST_INVALID', 'RenderManifest v3: template.duration_sec не совпадает со сценами');
    }
  }
  const audio = manifest.audio;
  if (audio !== null && audio !== undefined) {
    if (!isRecord(audio)) {
      fail('STORYBOARD_AUDIO_INVALID', 'RenderManifest v3: аудио должно быть объектом или null');
    } else {
      if (typeof audio.asset_id !== 'string' || typeof audio.checksum !== 'string') {
        fail('STORYBOARD_AUDIO_INVALID', 'RenderManifest v3: аудио без asset_id/checksum');
      }
      const audioStart = Number(audio.start_sec);
      const starts = [0, ...manifest.scenes.map((s) => (isRecord(s) ? Number(s.start_sec) : Number.NaN))];
      if (!Number.isFinite(audioStart) || !starts.some((value) => Math.abs(value - audioStart) <= 0.0011)) {
        fail('STORYBOARD_AUDIO_INVALID', 'RenderManifest v3: start_sec аудио должен быть 0 или началом сцены');
      }
    }
  }
  const variants = manifest.variants;
  if (!isRecord(variants) || variants.without_music !== true) {
    fail('MANIFEST_INVALID', 'RenderManifest v3: without_music обязателен');
  }
  const withMusic = audio !== null && audio !== undefined;
  if (isRecord(variants) && variants.with_music !== withMusic) {
    fail('MANIFEST_INVALID', 'RenderManifest v3: with_music не согласован с аудио');
  }
  const checksum = manifest.checksum;
  if (typeof checksum !== 'string' || !/^[0-9a-f]{64}$/.test(checksum)) {
    fail('MANIFEST_INVALID', 'RenderManifest v3: checksum должен быть SHA-256 hex');
  } else {
    const { checksum: _ignored, ...base } = manifest;
    void _ignored;
    const expected = createHash('sha256').update(canonicalJson(base)).digest('hex');
    if (expected !== checksum) fail('MANIFEST_INVALID', 'RenderManifest v3: checksum не совпадает с каноническим JSON');
  }
  return { ok: issues.length === 0, issues };
}

function isTemplateMediaKindValue(value: unknown): value is TemplateMediaKind {
  return value === 'photo' || value === 'video' || value === 'meme' || value === 'author_video';
}

export function assertManifestSafe(manifest: RenderManifest): string[] {
  const issues: string[] = [];
  if (manifest.output.width !== 1080 || manifest.output.height !== 1920) issues.push('разрешение не 1080x1920');
  if (manifest.output.fps !== 30) issues.push('fps не 30');
  if (manifest.output.aspect_ratio !== '9:16') issues.push('соотношение не 9:16');
  if (manifest.scenes.length < 3 || manifest.scenes.length > 6) issues.push('число сцен вне 3–6');
  const total = manifestTotalDurationSec(manifest);
  if (total <= 0 || total > 30.001) issues.push('длительность вне 1–30 секунд');
  for (const scene of manifest.scenes) {
    if (scene.duration_sec <= 0) issues.push(`сцена ${scene.ordinal}: неположительная длительность`);
  }
  return issues;
}

/** Проверка ffprobe-результата против manifest (частичный/битый файл не становится ready). */
export function validateProbedOutput(
  manifest: RenderManifest,
  probe: {
    width: number | null;
    height: number | null;
    fps: number | null;
    videoCodec: string | null;
    hasAudio: boolean;
    durationSec: number | null;
  },
  variant: 'with_music' | 'without_music',
): string[] {
  const issues: string[] = [];
  if (probe.width !== 1080) issues.push(`ширина ${probe.width} != 1080`);
  if (probe.height !== 1920) issues.push(`высота ${probe.height} != 1920`);
  if (probe.fps === null || Math.abs(probe.fps - 30) > 0.05) issues.push(`fps ${probe.fps} != 30`);
  if (probe.videoCodec !== 'h264') issues.push(`видеокодек ${probe.videoCodec} != h264`);
  if (probe.durationSec === null || probe.durationSec <= 0 || probe.durationSec > 30.5) {
    issues.push(`длительность ${probe.durationSec} вне 1–30с`);
  }
  const total = manifestTotalDurationSec(manifest);
  if (probe.durationSec !== null && Math.abs(probe.durationSec - total) > 1.5) {
    issues.push(`длительность ${probe.durationSec} не совпадает с manifest ${total}`);
  }
  if (variant === 'with_music' && !probe.hasAudio) issues.push('with_music: нет аудиодорожки');
  if (variant === 'without_music' && probe.hasAudio) issues.push('without_music: неожиданная аудиодорожка');
  return issues;
}
