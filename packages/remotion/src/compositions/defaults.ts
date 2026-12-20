import {
  DESIGN_CODE_V1,
  type CompositionType,
} from '@reels/contracts';
import type { RenderCompositionProps, RenderScene } from '../types';

/**
 * Минимальные defaultProps для регистрации композиций в Remotion. В worker
 * всегда передаются props из RenderManifest v2; значения используются только
 * для Studio/валидации типов и соответствуют design-code.v1 (3 сцены, цветной
 * фон, без медиа/текста).
 */
export function defaultCompositionProps(compositionType: CompositionType): RenderCompositionProps {
  const scenes: RenderScene[] = [1, 2, 3].map((ordinal) => ({
    ordinal,
    start_frame: (ordinal - 1) * 30,
    duration_frames: 30,
    display_frames: 30,
    transition: 'cut',
    transition_duration_frames: 0,
    enter_transition: 'cut',
    enter_transition_duration_frames: 0,
    background: { type: 'color', color: '#111111' },
    media: [],
    texts: [],
  }));
  return {
    render_props_version: 'remotion-props.v1',
    composition_type: compositionType,
    composition_id: compositionType,
    width: 1080,
    height: 1920,
    fps: 30,
    duration_in_frames: 90,
    scenes,
    design_code_version: DESIGN_CODE_V1.version,
    fonts: ['DejaVu Sans'],
    palette: ['#111111', '#ffffff', '#ffb703'],
    safe_zones: {
      top_px: DESIGN_CODE_V1.safeZones.top,
      bottom_px: DESIGN_CODE_V1.safeZones.bottom,
      side_px: DESIGN_CODE_V1.safeZones.side,
    },
    plate_padding_px: DESIGN_CODE_V1.platePaddingPx,
    checksum: '0'.repeat(64),
  };
}
