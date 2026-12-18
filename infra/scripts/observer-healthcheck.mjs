#!/usr/bin/env node
// Docker healthcheck for the separate observer service (Sprint 3, Day 33).
// The observer is a separate Compose service on the worker image with its own
// entrypoint. It must expose an internal health endpoint on OBSERVER_HEALTH_PORT
// (Compose sets 3003; the app default is also 3003); no port is published.
// Several conventional paths are tried so the healthcheck does not depend on
// one exact route.
//
// This is a monitoring-service healthcheck only: it is not part of the API
// readiness check and never gates API deployment.
const port = process.env.OBSERVER_HEALTH_PORT || '3003';
const paths = ['/health', '/health/live', '/health/ready', '/healthz'];
const timeoutMs = 4000;

const isHealthy = async (path) => {
  try {
    const response = await fetch(`http://127.0.0.1:${port}${path}`, {
      signal: AbortSignal.timeout(timeoutMs),
    });
    return response.ok;
  } catch {
    return false;
  }
};

for (const path of paths) {
  if (await isHealthy(path)) {
    process.exit(0);
  }
}

console.error(
  `observer-healthcheck: no healthy endpoint on 127.0.0.1:${port} (tried ${paths.join(', ')})`,
);
process.exit(1);
