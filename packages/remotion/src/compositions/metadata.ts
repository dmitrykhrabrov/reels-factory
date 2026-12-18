import type { CalculateMetadataFunction } from 'remotion';
import { REMOTION_COMPOSITION_IDS } from '../composition-id';
import type { RenderCompositionProps } from '../types';

/**
 * Метаданные композиции: длительность/формат берутся только из props
 * (RenderManifest v2), с проверкой соответствия типу и суммы сцен.
 * Remotion id — валидный id из mapping (с '-'), а не composition_type с '_'.
 */
export const calculateCompositionMetadata: CalculateMetadataFunction<RenderCompositionProps> = ({
  props,
  compositionId,
}) => {
  if (props.render_props_version !== 'remotion-props.v1') {
    throw new Error('Неподдерживаемая версия props композиции');
  }
  const expectedId = REMOTION_COMPOSITION_IDS[props.composition_type];
  if (props.composition_id !== props.composition_type || expectedId !== compositionId) {
    throw new Error(
      `Props типа ${props.composition_type} не соответствуют композиции ${compositionId} (ожидается ${expectedId ?? 'неизвестно'})`,
    );
  }
  if (props.width !== 1080 || props.height !== 1920 || props.fps !== 30) {
    throw new Error('Композиции доступен только формат 1080×1920 30 fps');
  }
  if (!Array.isArray(props.scenes) || props.scenes.length < 3 || props.scenes.length > 6) {
    throw new Error('Число сцен должно быть 3–6');
  }
  let total = 0;
  for (const scene of props.scenes) {
    if (!Number.isInteger(scene.duration_frames) || scene.duration_frames <= 0) {
      throw new Error(`Сцена ${scene.ordinal}: некорректная длительность`);
    }
    total += scene.duration_frames;
  }
  if (!Number.isInteger(props.duration_in_frames) || props.duration_in_frames !== total) {
    throw new Error('duration_in_frames не совпадает с суммой сцен');
  }
  if (props.duration_in_frames <= 0 || props.duration_in_frames > 30 * 30) {
    throw new Error('Длительность композиции вне 1–30с');
  }
  return { durationInFrames: props.duration_in_frames, fps: 30, width: 1080, height: 1920 };
};
