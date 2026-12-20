import {
  CANVAS,
  CONTENT_AREA,
  SAFE_ZONES,
  type CompositionSlotRole,
  type CompositionType,
} from '@reels/contracts';
import { remotionCompositionId } from '../../src/composition-id';
import type { ReferenceCase } from './reference-fixtures';

/** Запись о текст-слоте, попавшем в эталонный кадр (без секретов/URL). */
export interface ReferenceFrameText {
  slot_id: string;
  role: CompositionSlotRole;
  content: string;
  lines: string[];
  font_size_px: number;
  line_height: number;
  font_family: string;
  plate: { color: string; opacity: number } | null;
  /** Роль list (design-code.v2): маркеры/пункты и фактический висячий отступ. */
  list: Array<{ marker: string; lines: string[] }> | null;
  hanging_indent_px: number;
}

export interface ReferenceFrameRecord {
  case: ReferenceCase;
  checksum_sha256: string;
  width: number;
  height: number;
  texts: ReferenceFrameText[];
}

export interface ReferenceFramesManifest {
  schema_version: 'reference-frames.v1';
  sprint: '3.5';
  generated_by: 'packages/remotion/tests/reference/render-reference-frames.ts';
  design_code_version: string;
  bundle_version: string;
  remotion_version: string | null;
  chrome_mode: 'headless-shell';
  canvas: { width: 1080; height: 1920; fps: 30 };
  safe_zones: { top_px: number; bottom_px: number; side_px: number };
  content_area: { x: number; y: number; width: number; height: number };
  fonts: string[];
  frame_count: number;
  owner_confirmation: 'pending';
  notes: string;
  frames: Array<{
    file: string;
    composition_type: CompositionType;
    remotion_id: string;
    variant: string;
    scene_ordinal: number;
    frame: number;
    description: string;
    width: number;
    height: number;
    /** F-18: версия design-code кадра (v1/v2/v3) фиксируется для каждого кадра. */
    design_code_version: string;
    checksum_sha256: string;
    media_kinds: string[];
    text_slots: ReferenceFrameText[];
  }>;
}

const REFERENCE_FONTS = ['DejaVu Sans', 'Liberation Sans'];

/**
 * Манифест эталонных кадров: версии дизайн-кода/бандла/Remotion, safe zones,
 * список PNG с SHA-256 и параметрами текстовых слотов. Без времени/случайности —
 * одинаковый вход даёт одинаковый манифест (кроме checksum самих PNG, которые
 * зависят от рендера, но детерминированы при закреплённых версиях).
 */
export function buildReferenceFramesManifest(input: {
  frames: readonly ReferenceFrameRecord[];
  meta: {
    designCodeVersion: string;
    bundleVersion: string;
    remotionVersion: string | null;
    fonts?: readonly string[];
  };
}): ReferenceFramesManifest {
  return {
    schema_version: 'reference-frames.v1',
    sprint: '3.5',
    generated_by: 'packages/remotion/tests/reference/render-reference-frames.ts',
    design_code_version: input.meta.designCodeVersion,
    bundle_version: input.meta.bundleVersion,
    remotion_version: input.meta.remotionVersion,
    chrome_mode: 'headless-shell',
    canvas: { width: CANVAS.width, height: CANVAS.height, fps: CANVAS.fps },
    safe_zones: {
      top_px: SAFE_ZONES.top,
      bottom_px: SAFE_ZONES.bottom,
      side_px: SAFE_ZONES.side,
    },
    content_area: {
      x: CONTENT_AREA.x,
      y: CONTENT_AREA.y,
      width: CONTENT_AREA.width,
      height: CONTENT_AREA.height,
    },
    fonts: [...(input.meta.fonts ?? REFERENCE_FONTS)],
    frame_count: input.frames.length,
    owner_confirmation: 'pending',
    notes:
      'Эталонные still-кадры design-code.v1/v2/v3. Медиа — синтетические тестовые фикстуры; ' +
      'подтверждение владельца фиксируется отдельно после визуальной проверки.',
    frames: input.frames.map((frame) => ({
      file: frame.case.fileName,
      composition_type: frame.case.compositionType,
      remotion_id: remotionCompositionId(frame.case.compositionType),
      variant: frame.case.variant,
      scene_ordinal: frame.case.targetSceneOrdinal,
      frame: frame.case.frame,
      description: frame.case.description,
      width: frame.width,
      height: frame.height,
      design_code_version: frame.case.manifest.design_code_version,
      checksum_sha256: frame.checksum_sha256,
      media_kinds: [
        ...new Set(
          frame.case.manifest.scenes[frame.case.targetSceneOrdinal - 1]?.media.map((ref) => ref.kind) ?? [],
        ),
      ],
      text_slots: frame.texts,
    })),
  };
}
