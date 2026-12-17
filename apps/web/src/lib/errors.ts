import { ApiError } from '@reels/api-client';

export interface UiError {
  message: string;
  code?: string;
  trace_id?: string;
  status?: number;
}

export function toUiError(error: unknown): UiError {
  if (error instanceof ApiError) {
    return {
      message: error.message,
      code: error.code,
      trace_id: error.traceId,
      status: error.status,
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

/**
 * Подсказка по HTTP-статусу для UI. Код и trace_id показывает ErrorNotice,
 * сырые ответы провайдера/stack trace не выводятся.
 */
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
