import { ArgumentsHost, Catch, ExceptionFilter, HttpException, HttpStatus } from '@nestjs/common';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { TRACE_HEADER } from '@reels/config';
import { AppError } from './errors';

const STATUS_TO_CODE: Record<number, string> = {
  400: 'VALIDATION_ERROR',
  401: 'UNAUTHORIZED',
  403: 'FORBIDDEN',
  404: 'NOT_FOUND',
  409: 'JOB_STATE_CONFLICT',
};

function safeMessage(value: unknown, fallback: string): string {
  if (typeof value === 'string' && value.trim()) return value;
  return fallback;
}

/**
 * Единый конверт ошибки. Внутренние детали и stack trace не уходят клиенту;
 * trace_id берётся из Fastify request.id (он же пишется в JSON-логи).
 */
@Catch()
export class AllExceptionsFilter implements ExceptionFilter {
  catch(exception: unknown, host: ArgumentsHost): void {
    const ctx = host.switchToHttp();
    const request = ctx.getRequest<FastifyRequest>();
    const reply = ctx.getResponse<FastifyReply>();
    const traceId = request.id || 'unknown';

    let status = 500;
    let code = 'INTERNAL_ERROR';
    let message = 'Внутренняя ошибка сервера';
    let details: Record<string, unknown> | undefined;

    if (exception instanceof AppError) {
      status = exception.status;
      code = exception.code;
      message = exception.message;
      details = exception.details;
    } else if (exception instanceof HttpException) {
      status = exception.getStatus();
      code = STATUS_TO_CODE[status] ?? (status >= 500 ? 'INTERNAL_ERROR' : 'VALIDATION_ERROR');
      const response = exception.getResponse();
      if (typeof response === 'string') {
        message = safeMessage(response, message);
      } else if (response && typeof response === 'object') {
        const r = response as { message?: unknown; code?: unknown };
        message = safeMessage(r.message, message);
        if (typeof r.code === 'string') code = r.code;
      }
    } else if (exception && typeof exception === 'object' && typeof (exception as { statusCode?: unknown }).statusCode === 'number') {
      // Ошибки Fastify/парсера тела (например, multipart body too large).
      status = (exception as { statusCode: number }).statusCode;
      const isTemplateMedia = (request.url ?? '').includes('/v1/template-media');
      if (status === 413) {
        code = isTemplateMedia ? 'TEMPLATE_MEDIA_TOO_LARGE' : 'RAG_FILE_TOO_LARGE';
        message = 'Файл превышает допустимый размер';
      } else if (status === 415) {
        code = isTemplateMedia ? 'TEMPLATE_MEDIA_UNSUPPORTED' : 'RAG_UNSUPPORTED_TYPE';
        message = 'Неподдерживаемый тип файла';
      } else if (status === 429) {
        code = 'BUDGET_EXCEEDED';
        message = 'Превышен лимит запросов/бюджета';
      } else if (status >= 500) {
        code = 'INTERNAL_ERROR';
        message = 'Внутренняя ошибка сервера';
      } else {
        code = 'VALIDATION_ERROR';
        message = 'Некорректный запрос';
      }
    }

    if (status >= 500) {
      const err = exception instanceof Error ? exception : new Error(String(exception));
      request.log.error({ err, traceId }, 'unhandled request error');
    } else {
      request.log.info({ traceId, code, status }, 'request rejected');
    }

    const body: { error: { code: string; message: string; trace_id: string; details?: Record<string, unknown> } } = {
      error: { code, message, trace_id: traceId },
    };
    if (details && Object.keys(details).length > 0) body.error.details = details;

    if (!reply.sent) {
      reply.code(status).header(TRACE_HEADER, traceId);
      // Day 34 (FR-D34-26): Retry-After для 429 RATE_LIMITED/BUDGET_EXCEEDED из
      // безопасного details.retry_after_sec (секунды, ≥1); других заголовков нет.
      const retryAfter = details?.retry_after_sec;
      if (status === 429 && typeof retryAfter === 'number' && Number.isFinite(retryAfter)) {
        reply.header('retry-after', String(Math.max(1, Math.ceil(retryAfter))));
      }
      reply.send(body);
    }
  }
}

export const HEALTH_503 = HttpStatus.SERVICE_UNAVAILABLE;
