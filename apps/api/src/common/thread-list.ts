import { ValidationError } from './errors';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const PREVIEW_MAX_CHARS = 200;

/** Курсор списка thread'ов: updated_at DESC, id DESC (стабильная пагинация). */
export function encodeThreadCursor(updatedAt: Date, id: string): string {
  return Buffer.from(JSON.stringify({ u: updatedAt.toISOString(), i: id }), 'utf8').toString('base64url');
}

export function decodeThreadCursor(cursor: string): { updatedAt: Date; id: string } {
  try {
    const parsed = JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8')) as { u?: unknown; i?: unknown };
    if (typeof parsed.u !== 'string' || typeof parsed.i !== 'string' || !UUID_RE.test(parsed.i)) {
      throw new Error('bad cursor');
    }
    const updatedAt = new Date(parsed.u);
    if (Number.isNaN(updatedAt.getTime())) throw new Error('bad cursor date');
    return { updatedAt, id: parsed.i };
  } catch {
    throw new ValidationError('Некорректный курсор пагинации');
  }
}

/** Безопасный preview первого сообщения: одна строка, без управляющих символов, ≤200 символов. */
export function threadPreview(content: string | null | undefined): string | null {
  if (!content) return null;
  const normalized = content.replace(/\s+/g, ' ').trim();
  if (!normalized) return null;
  const chars = Array.from(normalized);
  if (chars.length <= PREVIEW_MAX_CHARS) return normalized;
  return `${chars.slice(0, PREVIEW_MAX_CHARS - 1).join('')}…`;
}
