/**
 * F-14 (Sprint 3.5): безопасная диагностика ошибок AI-провайдера помощника.
 *
 * Наружу (в API-ошибку, assistant-события и мониторинг) уходят только
 * закрытые поля: stage/attempt/provider/provider_code/provider_type/
 * provider_status (и безопасный timeout для таймаутов). Сырые body/headers/
 * message/stack провайдера, промпты и секреты сюда не попадают.
 */
import { LlmProviderError } from '../ai/llm.port';

export const ASSISTANT_STAGE = 'assistant';

const PROVIDER_CODE_RE = /^[a-z][a-z0-9_]{0,31}$/;
const PROVIDER_NAME_RE = /^[a-z][a-z0-9_-]{0,31}$/;
const TOKEN_RE = /^[a-z][a-z0-9_]{0,31}$/;

const PROVIDER_TYPES = new Set(['config', 'network', 'http', 'response', 'fake', 'unknown']);
const SAFE_DETAIL_KEYS = [
  'stage',
  'attempt',
  'provider',
  'provider_code',
  'provider_type',
  'provider_status',
  'timeout_ms',
  'type',
  // Day 34 (FR-D34-32): reason='ai_queue_busy' при занятости семафора API.
  'reason',
  // Day 34 (FR-D34-28): фактическая модель вызова.
  'model',
] as const;

function isSafeString(value: unknown, re: RegExp): value is string {
  return typeof value === 'string' && re.test(value);
}

/**
 * Детали AI_PROVIDER_ERROR в формате fix-01: закрытые provider_code/type/status.
 * Для неизвестной ошибки — явный fallback unexpected/unknown; message ошибки
 * (может содержать тело/ключ провайдера) не переносится.
 */
export function providerErrorDetails(
  error: unknown,
  provider: string,
  stage: string,
  attempt: number,
  model?: string,
): Record<string, unknown> {
  const details: Record<string, unknown> = {
    stage,
    attempt,
    provider,
    provider_code: 'unexpected',
    provider_type: 'unknown',
    // Day 34 (FR-D34-28): фактическая модель вызова.
    ...(model ? { model } : {}),
  };
  if (error instanceof LlmProviderError) {
    details.provider_code = error.providerCode;
    details.provider_type = error.providerType;
    if (typeof error.providerStatus === 'number' && Number.isFinite(error.providerStatus)) {
      details.provider_status = error.providerStatus;
    }
  }
  return details;
}

/** Безопасные детали таймаута стадии (без provider_code: провайдер не ответил). */
export function providerTimeoutDetails(
  provider: string,
  stage: string,
  attempt: number,
  timeoutMs: number,
  type: 'stage_timeout' | 'assistant_timeout',
): Record<string, unknown> {
  return { stage, attempt, provider, timeout_ms: timeoutMs, type };
}

/**
 * Whitelist-фильтр деталей перед записью в события/БД/повтор failed-turn.
 * Произвольные ключи и значения неверного типа/формата отбрасываются.
 */
export function pickSafeProviderDetails(details: Record<string, unknown> | undefined): Record<string, unknown> {
  if (!details) return {};
  const picked: Record<string, unknown> = {};
  for (const key of SAFE_DETAIL_KEYS) {
    if (!Object.prototype.hasOwnProperty.call(details, key)) continue;
    const value = details[key];
    if (key === 'provider_code') {
      if (isSafeString(value, PROVIDER_CODE_RE)) picked[key] = value;
    } else if (key === 'provider_type') {
      if (typeof value === 'string' && PROVIDER_TYPES.has(value)) picked[key] = value;
    } else if (key === 'provider') {
      if (isSafeString(value, PROVIDER_NAME_RE)) picked[key] = value;
    } else if (key === 'provider_status') {
      if (typeof value === 'number' && Number.isInteger(value) && value >= 100 && value <= 599) picked[key] = value;
    } else if (key === 'attempt') {
      if (typeof value === 'number' && Number.isInteger(value) && value >= 1 && value <= 10_000) picked[key] = value;
    } else if (key === 'timeout_ms') {
      if (typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= 3_600_000) picked[key] = value;
    } else if (key === 'stage' || key === 'type' || key === 'reason') {
      if (isSafeString(value, TOKEN_RE)) picked[key] = value;
    } else if (key === 'model') {
      if (typeof value === 'string' && /^[A-Za-z0-9][A-Za-z0-9_.:/-]{0,63}$/.test(value)) picked[key] = value;
    }
  }
  return picked;
}
