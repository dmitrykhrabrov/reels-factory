import type { JobStatus } from '@reels/api-client';
import type { ScaleDefinition } from './types';

const STATUS_LABELS: Record<JobStatus, string> = {
  queued: 'В очереди',
  processing: 'Обработка',
  awaiting_selection: 'Ожидает выбора идеи',
  succeeded: 'Готово',
  failed: 'Ошибка',
};

export function statusLabel(status: string): string {
  return (STATUS_LABELS as Record<string, string>)[status] ?? status;
}

export function roleLabel(role: string): string {
  if (role === 'owner') return 'владелец';
  if (role === 'author') return 'автор';
  return role;
}

export function promptKindLabel(kind: string): string {
  switch (kind) {
    case 'system':
      return 'системный';
    case 'invariants':
      return 'инварианты';
    case 'profile':
      return 'профиль';
    case 'design_code':
      return 'дизайн-код';
    default:
      return kind;
  }
}

export function visualKindLabel(kind: string): string {
  switch (kind) {
    case 'text':
      return 'текст';
    case 'stock':
      return 'сток';
    case 'author_video':
      return 'видео автора';
    case 'none':
      return 'без визуала';
    default:
      return kind;
  }
}

function pad(value: number): string {
  return value < 10 ? `0${value}` : String(value);
}

/** Локальное время устройства, без Intl-зависимости. */
export function formatDateTime(value: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return `${pad(date.getDate())}.${pad(date.getMonth() + 1)}.${date.getFullYear()} ${pad(
    date.getHours(),
  )}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`;
}

export function formatCost(value: number): string {
  if (!Number.isFinite(value)) return '—';
  return `${value.toFixed(6)} USD`;
}

/**
 * В сгенерированных типах часть nullable-строк временно описана как Record<string, never>.
 * Читаем такие поля как unknown, не заводя собственных DTO.
 */
export function asNonEmptyString(value: unknown): string | null {
  return typeof value === 'string' && value.length > 0 ? value : null;
}

export function scaleValueLabel(scale: ScaleDefinition, value: string | number): string {
  if (scale.options) {
    const option = scale.options.find((candidate) => candidate.value === value);
    if (option) return `${option.label} (${String(value)})`;
  }
  return String(value);
}
