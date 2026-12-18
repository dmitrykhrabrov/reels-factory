import type { CSSProperties } from 'react';
import type { CompositionTransition } from '@reels/contracts';

/** Чистые функции раскладки/анимации: детерминированы, без времени/случайности/сети. */

export function clamp01(value: number): number {
  if (!Number.isFinite(value)) return 0;
  if (value <= 0) return 0;
  if (value >= 1) return 1;
  return value;
}

/** Прогресс эффекта по кадру (Ken Burns): первый кадр 0, последний 1. */
export function timelineProgress(frame: number, durationFrames: number): number {
  if (durationFrames <= 1) return 1;
  return clamp01(frame / (durationFrames - 1));
}

/** Прогресс перехода входа: 0 в начале, 1 после transitionFrames. */
export function transitionProgress(frame: number, transitionFrames: number): number {
  if (transitionFrames <= 0) return 1;
  return clamp01(frame / transitionFrames);
}

/**
 * Распределяет кадры сцены между медиа-элементами (секвенция): поровну,
 * остаток — первым сегментам. Сумма durationFrames равна totalFrames.
 */
export function mediaSegmentTimeline(
  totalFrames: number,
  count: number,
): Array<{ start_frame: number; duration_frames: number }> {
  if (!Number.isInteger(totalFrames) || totalFrames <= 0) {
    throw new Error('mediaSegmentTimeline: totalFrames должен быть целым > 0');
  }
  if (!Number.isInteger(count) || count < 0) {
    throw new Error('mediaSegmentTimeline: count должен быть целым ≥ 0');
  }
  if (count === 0) return [];
  const base = Math.floor(totalFrames / count);
  const remainder = totalFrames % count;
  const segments: Array<{ start_frame: number; duration_frames: number }> = [];
  let cursor = 0;
  for (let index = 0; index < count; index += 1) {
    const duration = base + (index < remainder ? 1 : 0);
    segments.push({ start_frame: cursor, duration_frames: duration });
    cursor += duration;
  }
  return segments;
}

/**
 * Окно показа сцены с учётом входа следующей (переход-наложение): предыдущая
 * сцена остаётся под входящей на время её перехода. Суммарная длительность
 * композиции не меняется.
 */
export function sceneDisplayWindow(input: {
  startFrame: number;
  durationFrames: number;
  /** Первая сцена не имеет перехода входа. */
  isFirst: boolean;
  transition: CompositionTransition;
  transitionFrames: number;
  nextStartFrame: number | null;
  nextTransition: CompositionTransition;
  nextTransitionFrames: number;
  totalFrames: number;
}): { displayFrames: number; enterTransition: CompositionTransition; enterTransitionFrames: number } {
  // Сцена i остаётся под входящей сценой i+1 на время её перехода.
  const overlap =
    input.nextStartFrame !== null && input.nextTransition !== 'cut'
      ? Math.max(0, Math.min(input.nextTransitionFrames, input.durationFrames))
      : 0;
  const displayFrames = Math.max(
    1,
    Math.min(input.durationFrames + overlap, Math.max(1, input.totalFrames - input.startFrame)),
  );
  return {
    displayFrames,
    enterTransition: input.isFirst ? 'cut' : input.transition,
    enterTransitionFrames: input.isFirst ? 0 : Math.max(0, Math.min(input.transitionFrames, input.durationFrames)),
  };
}

/**
 * Стиль входа сцены. Вход первой сцены — cut. Допустимые переходы дизайн-кода:
 * fade (прозрачность), slide (сдвиг), wipe (clip-path), zoom (1.0→1.06 + fade).
 */
export function transitionStyle(transition: CompositionTransition, progress: number): CSSProperties {
  const p = clamp01(progress);
  switch (transition) {
    case 'fade':
      return { opacity: p };
    case 'slide':
      return { transform: `translateX(${Math.round((1 - p) * 10000) / 100}%)` };
    case 'wipe':
      return { clipPath: `inset(0 0 0 ${Math.round((1 - p) * 10000) / 100}%)` };
    case 'zoom':
      return { opacity: p, transform: `scale(${1 + 0.06 * p})` };
    case 'cut':
    default:
      return {};
  }
}

export function kenBurnsTransform(
  kenBurns: { scale_from: number; scale_to: number; pan_x?: number; pan_y?: number },
  progress: number,
): string {
  const p = clamp01(progress);
  const scale = kenBurns.scale_from + (kenBurns.scale_to - kenBurns.scale_from) * p;
  const panX = (kenBurns.pan_x ?? 0) * p;
  const panY = (kenBurns.pan_y ?? 0) * p;
  return `translate(${Math.round(panX * 100000) / 1000}%, ${Math.round(panY * 100000) / 1000}%) scale(${Math.round(scale * 100000) / 100000})`;
}

/** Простое появление текста: fade + сдвиг вниз на 12px в пределах зоны (без random). */
export function textAppearance(frame: number, durationFrames: number): { opacity: number; translateY: number } {
  const p = clamp01(frame / Math.max(1, Math.min(8, durationFrames)));
  return { opacity: p, translateY: Math.round((1 - p) * 12 * 100) / 100 };
}

export function hexToRgb(hex: string): [number, number, number] {
  const normalized = hex.startsWith('#') ? hex.slice(1) : hex;
  return [
    Number.parseInt(normalized.slice(0, 2), 16),
    Number.parseInt(normalized.slice(2, 4), 16),
    Number.parseInt(normalized.slice(4, 6), 16),
  ];
}

export function hexToRgba(hex: string, opacity: number): string {
  const [r, g, b] = hexToRgb(hex);
  return `rgba(${r}, ${g}, ${b}, ${clamp01(opacity)})`;
}
