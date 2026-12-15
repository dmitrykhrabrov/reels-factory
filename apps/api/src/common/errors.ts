import type { HttpErrorCode } from '@reels/contracts';

/**
 * Прикладная ошибка с устойчивым кодом. HTTP-слой (фильтр) превращает её
 * в единый конверт `{ error: { code, message, trace_id, details? } }`.
 * Бизнес-логика (роли, профиль, идемпотентность, состояние job) живёт в сервисах.
 */
export class AppError extends Error {
  constructor(
    readonly code: HttpErrorCode | string,
    readonly status: number,
    message: string,
    readonly details?: Record<string, unknown>,
  ) {
    super(message);
    this.name = 'AppError';
  }
}

export class ValidationError extends AppError {
  constructor(message: string, details?: Record<string, unknown>) {
    super('VALIDATION_ERROR', 400, message, details);
  }
}

export class UnauthorizedError extends AppError {
  constructor(message = 'Требуется авторизация') {
    super('UNAUTHORIZED', 401, message);
  }
}

export class ForbiddenError extends AppError {
  constructor(message = 'Доступ запрещён') {
    super('FORBIDDEN', 403, message);
  }
}

export class NotFoundError extends AppError {
  constructor(message = 'Ресурс не найден') {
    super('NOT_FOUND', 404, message);
  }
}

export class IdempotencyConflictError extends AppError {
  constructor(message = 'Idempotency-Key уже использован с другим payload') {
    super('IDEMPOTENCY_CONFLICT', 409, message);
  }
}

export class JobStateConflictError extends AppError {
  constructor(message = 'Операция недопустима в текущем состоянии job') {
    super('JOB_STATE_CONFLICT', 409, message);
  }
}
