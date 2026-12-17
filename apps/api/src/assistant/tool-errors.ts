/** Управляемая ошибка инструмента: код возвращается модели как данные, не HTTP-авария. */
export class ToolExecutionError extends Error {
  constructor(
    readonly code: string,
    message: string,
  ) {
    super(message);
    this.name = 'ToolExecutionError';
  }
}

export class ToolTimeoutError extends Error {
  constructor() {
    super('Превышен таймаут инструмента');
    this.name = 'ToolTimeoutError';
  }
}
