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
