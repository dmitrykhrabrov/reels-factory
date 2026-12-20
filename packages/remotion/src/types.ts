import type {
  CompositionSlotRole,
  CompositionTransition,
  CompositionType,
  DesignCodeVersion,
  TemplateMediaKind,
} from '@reels/contracts';

/**
 * Типизированные props Remotion-композиций Sprint 3.5.
 *
 * Props собираются только кодом из RenderManifest v2 (`buildCompositionProps`) и
 * фиксированного бандла. Модель/пользователь не передают код, CSS, URL, пути,
 * команды или фильтры: здесь только проверенные значения из манифеста, локальные
 * имена медиа (`media/...` в public бандла) и раскладка из design-code.v1.
 */

/** Локальный медиа-файл, загруженный worker-ом из приватного S3 и проверенный по SHA-256. */
export interface RenderMediaFileInput {
  asset_id: string;
  kind: TemplateMediaKind;
  checksum: string;
  file_path: string;
  /** Длительность исходного видео (для in_sec/out_sec и циклического повтора). */
  duration_sec: number | null;
}

export interface RenderMediaSegment {
  asset_id: string;
  kind: TemplateMediaKind;
  media_type: 'image' | 'video';
  /** Локальный путь внутри public бандла: `media/<asset>.ext`; без URL и абсолютных путей. */
  src: string;
  order: number;
  /** Кадры относительно начала сцены. */
  start_frame: number;
  duration_frames: number;
  fit: 'cover' | 'contain';
  position: 'center' | 'top' | 'bottom';
  in_sec: number | null;
  out_sec: number | null;
  source_duration_sec: number | null;
  ken_burns: { scale_from: number; scale_to: number; pan_x?: number; pan_y?: number } | null;
}

export interface RenderTextSpec {
  slot_id: string;
  role: CompositionSlotRole;
  content: string;
  max_lines: number;
  color: string;
  plate: { color: string; opacity: number } | null;
  font_family: string;
  font_weight: number;
  font_size_px: number;
  line_height: number;
  block_height_px: number;
  lines: string[];
  /** Роль list (design-code.v2): пункты с номером 1.–5. и висячий отступ не меньше 48 px (по ширине маркера). */
  list: Array<{ marker: string; lines: string[] }> | null;
  hanging_indent_px: number;
  /** Зона design-code версии манифеста (не хардкод в композиции). */
  zone: { x: number; y: number; width: number; height: number };
  align: 'flex-start' | 'center' | 'flex-end';
  plate_padding_px: number;
}

export interface RenderScene {
  ordinal: number;
  start_frame: number;
  duration_frames: number;
  /** Длительность показа с учётом входа следующей сцены (переход-наложение). */
  display_frames: number;
  transition: CompositionTransition;
  transition_duration_frames: number;
  /** Переход входа самой сцены; у первой сцены — cut. */
  enter_transition: CompositionTransition;
  enter_transition_duration_frames: number;
  background: { type: 'color'; color: string } | { type: 'media' };
  media: RenderMediaSegment[];
  texts: RenderTextSpec[];
}

export interface RenderCompositionProps {
  /** Требуется Remotion: props композиции — JSON-сериализуемый объект. */
  [key: string]: unknown;
  render_props_version: 'remotion-props.v1';
  composition_type: CompositionType;
  composition_id: CompositionType;
  width: 1080;
  height: 1920;
  fps: 30;
  duration_in_frames: number;
  scenes: RenderScene[];
  /** Версия дизайн-кода, по которой посчитана раскладка (v1/v2). */
  design_code_version: DesignCodeVersion;
  fonts: string[];
  palette: string[];
  safe_zones: { top_px: number; bottom_px: number; side_px: number };
  plate_padding_px: number;
  /** Seed/идентичность входа: manifest.checksum. Композиции детерминированы и без random. */
  checksum: string;
}

/** Ошибка сборки props/рендера с кодом, сценой/слотом/ассетом (без секретов/текстов). */
export class CompositionPropsError extends Error {
  constructor(
    readonly code: string,
    message: string,
    readonly sceneOrdinal?: number,
    readonly slotId?: string,
    readonly assetId?: string,
  ) {
    super(message);
    this.name = 'CompositionPropsError';
  }
}
