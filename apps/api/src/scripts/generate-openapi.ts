import 'reflect-metadata';
import fs from 'node:fs';
import path from 'node:path';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import { createApiApp } from '../bootstrap';

/**
 * Генерация OpenAPI 3.1 из Nest DTO/контроллеров. Спецификация коммитится в
 * packages/contracts/openapi.json; клиент генерируется из неё.
 * Запуск: node dist/scripts/generate-openapi.js (нужен собранный dist).
 */
async function main(): Promise<void> {
  process.env.OPENAPI_GENERATION = '1';
  if (!process.env.DATABASE_URL) {
    process.env.DATABASE_URL = 'postgres://postgres:postgres@localhost:5432/reels_openapi';
  }
  if (!process.env.JWT_SECRET) {
    process.env.JWT_SECRET = 'openapi-generation-only-secret-0123456789abcdef';
  }

  const app = await createApiApp();
  await app.init();
  try {
    const config = new DocumentBuilder()
      .setTitle('Reels Factory API')
      .setDescription(
        'Sprint 1 + Sprint 2 контракт (TZ v1.0 S2): аддитивные поля/endpoints. Профиль определяется сервером по JWT; ' +
          'profile_id в теле запрещён. Async jobs: 202 + polling; assistant/RAG-чат — синхронные с дедлайном. ' +
          'Ошибки — единый конверт с trace_id. Секреты только в env; в контракте их нет.',
      )
      .setVersion('2.0.0')
      .setOpenAPIVersion('3.1.0')
      .addServer('/api', 'Публичный base path: Caddy отдаёт /api/* → API со strip prefix')
      .addBearerAuth({ type: 'http', scheme: 'bearer', bearerFormat: 'JWT' }, 'bearer')
      .build();
    const document = SwaggerModule.createDocument(app, config, {
      operationIdFactory: (controllerKey: string, methodKey: string) => `${controllerKey}_${methodKey}`,
    });
    const target = path.resolve(__dirname, '../../../../packages/contracts/openapi.json');
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, `${JSON.stringify(document, null, 2)}\n`, 'utf8');
    console.log(`openapi: written ${target}`);
  } finally {
    await app.close();
  }
}

main().catch((error: unknown) => {
  console.error('openapi generation failed:', error instanceof Error ? error.message : 'unknown error');
  process.exit(1);
});
