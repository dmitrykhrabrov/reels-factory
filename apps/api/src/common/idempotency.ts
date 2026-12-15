import { createHash } from 'node:crypto';
import { ValidationError } from './errors';

/** Idempotency-Key обязателен для create/select; отсутствие или мусор — 400 VALIDATION_ERROR. */
export function requireIdempotencyKey(value: string | string[] | undefined): string {
  const key = Array.isArray(value) ? value[0] : value;
  if (typeof key !== 'string' || key.trim().length === 0) {
    throw new ValidationError('Заголовок Idempotency-Key обязателен');
  }
  const trimmed = key.trim();
  if (trimmed.length > 200 || !/^[\x21-\x7E]+$/.test(trimmed)) {
    throw new ValidationError('Idempotency-Key: недопустимый формат (1–200 печатных ASCII-символов)');
  }
  return trimmed;
}

/** Стабильная сериализация JSON: одинаковый порядок ключей → одинаковый hash. */
export function canonicalJson(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map((v) => canonicalJson(v)).join(',')}]`;
  const obj = value as Record<string, unknown>;
  const keys = Object.keys(obj)
    .filter((k) => obj[k] !== undefined)
    .sort();
  return `{${keys.map((k) => `${JSON.stringify(k)}:${canonicalJson(obj[k])}`).join(',')}}`;
}

export function hashRequest(value: unknown): string {
  return createHash('sha256').update(canonicalJson(value)).digest('hex');
}
