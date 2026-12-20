import { ApiError } from '@reels/api-client';

export interface UiError {
  message: string;
  code?: string;
  trace_id?: string;
  status?: number;
  /** Структурированные детали из `error.details` (без секретов/сырых тел). */
  details?: Record<string, unknown>;
}

export function toUiError(error: unknown): UiError {
  if (error instanceof ApiError) {
    return {
      message: error.message,
      code: error.code,
      trace_id: error.traceId,
      status: error.status,
      ...(error.details ? { details: error.details } : {}),
    };
  }
  if (error instanceof Error) {
    const isNetworkError = error instanceof TypeError && /fetch|network/i.test(error.message);
    return {
      message: isNetworkError
        ? 'Не удалось подключиться к API. Проверьте сеть и адрес API.'
        : error.message,
    };
  }
  return { message: 'Неизвестная ошибка' };
}

/** Безопасное поле `details` из whitelist для отображения в ErrorNotice. */
export interface UiErrorDetail {
  key: string;
  label: string;
  value: string;
}

const DETAIL_FIELDS: Array<{ key: string; label: string; type: 'string' | 'number' }> = [
  { key: 'stage', label: 'Стадия', type: 'string' },
  { key: 'attempt', label: 'Попытка', type: 'number' },
  { key: 'provider', label: 'Провайдер', type: 'string' },
  { key: 'provider_code', label: 'Код провайдера', type: 'string' },
  { key: 'provider_type', label: 'Тип ошибки провайдера', type: 'string' },
  { key: 'provider_status', label: 'HTTP-статус провайдера', type: 'number' },
  { key: 'type', label: 'Тип', type: 'string' },
];

const MAX_DETAIL_STRING_LENGTH = 200;

/**
 * Достаёт только безопасные поля `details` из закрытого whitelist с проверкой
 * типа/длины. Произвольные ключи, сырые ответы и секреты не выводятся.
 */
export function extractErrorDetails(details: Record<string, unknown> | undefined): UiErrorDetail[] {
  if (!details) return [];
  const items: UiErrorDetail[] = [];
  for (const field of DETAIL_FIELDS) {
    const value = details[field.key];
    if (field.type === 'string') {
      if (typeof value !== 'string') continue;
      const trimmed = value.trim();
      if (trimmed.length === 0 || trimmed.length > MAX_DETAIL_STRING_LENGTH) continue;
      items.push({ key: field.key, label: field.label, value: trimmed });
    } else {
      if (typeof value !== 'number' || !Number.isFinite(value)) continue;
      items.push({ key: field.key, label: field.label, value: String(value) });
    }
  }
  return items;
}

export function errorHint(error: UiError): string | null {
  switch (error.status) {
    case 400:
      return 'Проверьте обязательные поля и флаги прав.';
    case 401:
      return 'Сессия истекла или недействительна. Войдите снова.';
    case 403:
      return 'Недостаточно прав для этого действия.';
    case 404:
      return 'Ресурс не найден или недоступен в вашем профиле.';
    case 409:
      return 'Конфликт состояния или истёкшая заявка. Обновите данные и повторите действие.';
    case 413:
      return 'Файл превышает допустимый размер.';
    case 415:
      return 'Тип файла не поддерживается.';
    case 422:
      return 'Операция отклонена ограничением или валидацией.';
    case 429:
      return 'Превышен лимит или бюджет. Повторите позже.';
    default:
      if (error.status !== undefined && error.status >= 500) {
        return 'Ошибка сервера или AI-провайдера. Повторите позже.';
      }
      return null;
  }
}
