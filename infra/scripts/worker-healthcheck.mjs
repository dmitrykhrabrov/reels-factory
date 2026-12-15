#!/usr/bin/env node
// Docker healthcheck for the worker container (Sprint 1).
// The worker is expected to upsert worker_heartbeats (worker_id, last_seen_at)
// every WORKER_HEARTBEAT_MS (see apps/api/src/database/schema.ts and TZ FR-S1-18).
// This check fails when the heartbeat for this WORKER_ID is missing or stale.
// Secrets (DATABASE_URL) are read from the container env and never printed.
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const apiPackageJson = fileURLToPath(new URL('../../apps/api/package.json', import.meta.url));
const requireFromApi = createRequire(apiPackageJson);
let Client;
try {
  ({ Client } = requireFromApi('pg'));
} catch {
  console.error('worker-healthcheck: cannot load pg from apps/api');
  process.exit(1);
}

const workerId = process.env.WORKER_ID || 'reels-worker';
const heartbeatMs = Number(process.env.WORKER_HEARTBEAT_MS) || 10000;
const maxAgeMs = Math.max(60000, heartbeatMs * 4);
const databaseUrl = process.env.DATABASE_URL;
if (!databaseUrl) {
  console.error('worker-healthcheck: DATABASE_URL is not set');
  process.exit(1);
}

const client = new Client({
  connectionString: databaseUrl,
  connectionTimeoutMillis: 4000,
  query_timeout: 4000,
});

let exitCode = 1;
try {
  await client.connect();
  const result = await client.query(
    `select last_seen_at
       from worker_heartbeats
      where worker_id = $1
        and last_seen_at > now() - ($2::int * interval '1 millisecond')
      limit 1`,
    [workerId, maxAgeMs],
  );
  if (result.rowCount > 0) {
    exitCode = 0;
  } else {
    console.error(`worker-healthcheck: heartbeat for ${workerId} is missing or older than ${maxAgeMs}ms`);
  }
} catch (error) {
  console.error(
    `worker-healthcheck: query failed (${error && error.code ? error.code : 'error'})`,
  );
} finally {
  try {
    await client.end();
  } catch {
    // ignore close errors
  }
}

process.exit(exitCode);
