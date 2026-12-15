import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import { AppModule } from './app.module';
import { WorkerService } from './workers/worker.service';
import { createLogger } from './observability/logger';

const log = createLogger('worker-main');

async function main(): Promise<void> {
  const app = await NestFactory.createApplicationContext(AppModule, { logger: false });
  const worker = app.get(WorkerService);
  await worker.start();

  const shutdown = async (signal: string): Promise<void> => {
    log.info({ signal }, 'worker stopping');
    try {
      worker.stop();
      await app.close();
    } finally {
      process.exit(0);
    }
  };
  process.on('SIGINT', () => {
    void shutdown('SIGINT');
  });
  process.on('SIGTERM', () => {
    void shutdown('SIGTERM');
  });
}

main().catch((error: unknown) => {
  log.error({ error: error instanceof Error ? error.name : 'unknown' }, 'worker failed to start');
  console.error('worker failed to start:', error instanceof Error ? error.message : 'unknown error');
  process.exit(1);
});
