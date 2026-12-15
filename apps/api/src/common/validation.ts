import { ValidationError as ClassValidationError } from 'class-validator';
import { ValidationError as AppValidationError } from './errors';

export function flattenValidationErrors(
  errors: ClassValidationError[],
  parent = '',
): Array<{ path: string; messages: string[] }> {
  const out: Array<{ path: string; messages: string[] }> = [];
  for (const error of errors) {
    const path = parent ? `${parent}.${error.property}` : error.property;
    if (error.constraints && Object.keys(error.constraints).length > 0) {
      out.push({ path, messages: Object.values(error.constraints) });
    }
    if (error.children && error.children.length > 0) {
      out.push(...flattenValidationErrors(error.children, path));
    }
  }
  return out;
}

/** Фабрика для ValidationPipe: отдаёт наш AppError, а не сырые детали class-validator. */
export function validationExceptionFactory(errors: ClassValidationError[]): AppValidationError {
  const issues = flattenValidationErrors(errors);
  const message = issues
    .slice(0, 5)
    .map((issue) => `${issue.path}: ${issue.messages.join(', ')}`)
    .join('; ');
  return new AppValidationError(message || 'Ошибка валидации запроса', { issues });
}
