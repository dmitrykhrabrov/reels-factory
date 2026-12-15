import 'reflect-metadata';
import { ValidationPipe } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { FastifyAdapter, type NestFastifyApplication } from '@nestjs/platform-fastify';
import type { IncomingMessage } from 'node:http';
import { TRACE_HEADER } from '@reels/config';
import { AppModule } from './app.module';
import { AppConfigService } from './config';
import { AllExceptionsFilter } from './common/all-exceptions.filter';
import { resolveTraceId } from './common/trace';
import { validationExceptionFactory } from './common/validation';

/**
 * Создание HTTP-приложения (API). Один backend-код с worker; worker использует
 * AppModule через createApplicationContext.
 */
export async function createApiApp(): Promise<NestFastifyApplication> {
  const adapter = new FastifyAdapter({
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

  // Неизвестные маршруты обрабатывает штатный not-found Nest (NotFoundException),
  // который проходит через AllExceptionsFilter → единый конверт с trace_id.

  const app = await NestFactory.create<NestFastifyApplication>(AppModule, adapter, {
    logger: false,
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
