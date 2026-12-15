import { randomUUID } from 'node:crypto';
import { TRACE_HEADER } from '@reels/config';

export { TRACE_HEADER };

/** Trace-id запроса: принимаем входящий x-request-id в разумных пределах, иначе генерируем. */
export function resolveTraceId(incoming: string | string[] | undefined): string {
  const value = Array.isArray(incoming) ? incoming[0] : incoming;
  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (trimmed.length >= 8 && trimmed.length <= 100 && /^[A-Za-z0-9._:-]+$/.test(trimmed)) {
      return trimmed;
    }
  }
  return randomUUID();
}
