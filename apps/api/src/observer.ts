import 'reflect-metadata';
import { startObserverRuntime } from './observer/runtime';
import { createLogger } from './observability/logger';

const log = createLogger('observer-main');

async function main(): Promise<void> {
  const runtime = await startObserverRuntime(process.env);
  const shutdown = async (signal: string): Promise<void> => {
    log.info({ signal }, 'observer stopping');
    try {
      await runtime.stop();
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
  log.error({ error: error instanceof Error ? error.name : 'unknown' }, 'observer failed to start');
  console.error('observer failed to start:', error instanceof Error ? error.message : 'unknown error');
  process.exit(1);
});
