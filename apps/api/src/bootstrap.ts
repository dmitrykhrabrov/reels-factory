import 'reflect-metadata';
import { ValidationPipe } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { FastifyAdapter, type NestFastifyApplication } from '@nestjs/platform-fastify';
import type { IncomingMessage } from 'node:http';
import { TRACE_HEADER } from '@reels/config';
import { AppModule } from './app.module';
import { AppConfigService, loadConfig } from './config';
import { AllExceptionsFilter } from './common/all-exceptions.filter';
import { resolveTraceId } from './common/trace';
import { validationExceptionFactory } from './common/validation';

/**
 * Создание HTTP-приложения (API). Один backend-код с worker; worker использует
 * AppModule через createApplicationContext.
 */
export async function createApiApp(): Promise<NestFastifyApplication> {
  const adapter = new FastifyAdapter({
    // API не использует Nest-middleware (только роутер Fastify и хуки), поэтому
    // @fastify/middie не нужен. На Node 20.16 его CJS-require ESM path-to-regexp
    // падает (require() of ES Module ... not supported); skipMiddie убирает этот
    // require и для HTTP-сервера, и для генерации OpenAPI.
    skipMiddie: true,
    logger: {
      level: process.env.LOG_LEVEL ?? 'info',
      redact: {
        paths: [
          'req.headers.authorization',
          'req.headers.cookie',
          'res.headers["set-cookie"]',
          'req.body',
        ],
        censor: '[redacted]',
      },
    },
    requestIdHeader: false,
    genReqId: (req: IncomingMessage) => resolveTraceId(req.headers[TRACE_HEADER]),
    trustProxy: true,
  });

  const fastify = adapter.getInstance();
  fastify.addHook('onRequest', async (request, reply) => {
    reply.header(TRACE_HEADER, request.id);
  });

  // S2: multipart/form-data для загрузки RAG-документов. Тело собирается в Buffer
  // и разбирается нашим парсером (без @fastify/multipart); лимит — RAG_MAX_FILE_BYTES
  // + запас на поля/заголовки. Превышение обрабатывается единым фильтром ошибок.
  const bootConfig = loadConfig(process.env);
  // S3.5: тот же multipart-парсер обслуживает и медиа шаблонов (видео до 100 MB);
  // лимит парсера — максимум из RAG и template-media, доменные лимиты проверяются
  // сервисами (RAG_MAX_FILE_BYTES / TEMPLATE_MEDIA_MAX_*_BYTES).
  fastify.addContentTypeParser(
    /^multipart\/form-data/,
    {
      parseAs: 'buffer',
      bodyLimit: Math.max(bootConfig.RAG_MAX_FILE_BYTES, bootConfig.TEMPLATE_MEDIA_MAX_VIDEO_BYTES) + 5 * 1024 * 1024,
    },
    (_request, body, done) => {
      done(null, body);
    },
  );

  // Неизвестные маршруты обрабатывает штатный not-found Nest (NotFoundException),
  // который проходит через AllExceptionsFilter → единый конверт с trace_id.

  const app = await NestFactory.create<NestFastifyApplication>(AppModule, adapter, {
    logger: false,
    // Rethrow вместо process.exit(1) из exceptions zone: main.ts сам завершает
    // процесс при ошибке старта, а тесты/генерация видят реальную причину.
    abortOnError: false,
  });

  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: true,
      transform: true,
      transformOptions: { enableImplicitConversion: false },
      validationError: { target: false, value: false },
      exceptionFactory: validationExceptionFactory,
    }),
  );
  app.useGlobalFilters(new AllExceptionsFilter());

  const config = app.get(AppConfigService).get();
  if (config.corsOrigins.length > 0) {
    app.enableCors({
      origin: config.corsOrigins.includes('*') ? true : config.corsOrigins,
    });
  }
  app.enableShutdownHooks();
  return app;
}
