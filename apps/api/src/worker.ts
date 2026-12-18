import 'reflect-metadata';
import http from 'node:http';
import { NestFactory } from '@nestjs/core';
import { AppModule } from './app.module';
import { AppConfigService } from './config';
import { PrometheusService } from './metrics/prometheus.service';
import { WorkerService } from './workers/worker.service';
import { createLogger } from './observability/logger';

const log = createLogger('worker-main');

async function main(): Promise<void> {
  const app = await NestFactory.createApplicationContext(AppModule, { logger: false });
  const worker = app.get(WorkerService);
  await worker.start();

  // S3: /metrics worker только внутренняя сеть (порт WORKER_METRICS_PORT, Caddy не проксирует).
  const config = app.get(AppConfigService).get();
  const prometheus = app.get(PrometheusService);
  const metricsServer = http.createServer((req, res) => {
    const url = (req.url ?? '').split('?')[0];
    if (url === '/metrics') {
      prometheus
        .render()
        .then((body) => {
          res.writeHead(200, { 'content-type': 'text/plain; version=0.0.4; charset=utf-8' });
          res.end(body);
        })
        .catch(() => {
          res.writeHead(500, { 'content-type': 'text/plain' });
          res.end('metrics unavailable\n');
        });
      return;
    }
    res.writeHead(404, { 'content-type': 'text/plain' });
    res.end('not found\n');
  });
  await new Promise<void>((resolve) => metricsServer.listen(config.WORKER_METRICS_PORT, '0.0.0.0', resolve));

  const shutdown = async (signal: string): Promise<void> => {
    log.info({ signal }, 'worker stopping');
    try {
      worker.stop();
      await new Promise<void>((resolve) => metricsServer.close(() => resolve()));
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
