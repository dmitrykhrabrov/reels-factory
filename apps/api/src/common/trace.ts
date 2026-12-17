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

const TRACE_UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * S2-события/таблицы хранят trace_id как uuid. Если входящий trace не uuid,
 * генерируем uuid и используем его во всех ответах/событиях этого запроса.
 */
export function traceUuid(trace: string | undefined): string {
  return trace && TRACE_UUID_RE.test(trace) ? trace : randomUUID();
}
