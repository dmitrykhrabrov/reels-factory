import 'reflect-metadata';
import { createApiApp } from './bootstrap';
import { AppConfigService } from './config';
import { createLogger } from './observability/logger';

const log = createLogger('api');

async function main(): Promise<void> {
  const app = await createApiApp();
  const config = app.get(AppConfigService).get();
  // Внутренние пути: /v1/... и /health/...; Caddy снаружи отдаёт их под /api.
  await app.listen(config.PORT, config.HOST);
  log.info(
    { port: config.PORT, host: config.HOST, version: config.APP_VERSION, commit: config.APP_COMMIT_SHA },
    'api listening',
  );
}

main().catch((error: unknown) => {
  log.error({ error: error instanceof Error ? error.name : 'unknown' }, 'api failed to start');
  console.error('api failed to start:', error instanceof Error ? error.message : 'unknown error');
  process.exit(1);
});
