#!/usr/bin/env bash
# Root-only watchdog installed as /usr/local/sbin/reels-healthcheck and run by
# reels-watchdog.timer. Docker healthchecks alone do not restart a container;
# this script restarts containers reported unhealthy and checks API readiness.
# It is serialized against deploys with the same lock file. No secrets are
# loaded into the shell or printed; docker compose reads the root-only .env.
set -uo pipefail

APP_ROOT="${APP_ROOT:-/opt/reels-factory}"
STATE_DIR="$APP_ROOT/state"
PROJECT="${COMPOSE_PROJECT:-reels-factory}"
LOCK_FILE="${LOCK_FILE:-/run/lock/reels-deploy.lock}"
READY_FAILURES_FILE="/run/reels-watchdog-ready-failures"
MAX_READY_FAILURES=2

log() {
  printf '%s reels-watchdog: %s\n' "$(date -u +%Y-%m-%dT%H:%M:%SZ)" "$*"
}

if [[ ! -f "$APP_ROOT/docker-compose.yml" || ! -f "$APP_ROOT/.env" ]]; then
  log "stack files are missing; nothing to check"
  exit 0
fi

# Do not interfere with a deploy/rollback or another watchdog run.
mkdir -p "$(dirname "$LOCK_FILE")"
exec 9>"$LOCK_FILE"
flock -n 9 || {
  log "another deploy/rollback/watchdog is running; skipping"
  exit 0
}

TAG="$(cat "$STATE_DIR/current" 2>/dev/null || true)"
TAG="${TAG:-local}"

compose() {
  IMAGE_TAG="$TAG" docker compose \
    --project-name "$PROJECT" \
    --project-directory "$APP_ROOT" \
    --env-file "$APP_ROOT/.env" \
    -f "$APP_ROOT/docker-compose.yml" \
    "$@"
}

container_state() {
  docker inspect --format '{{.State.Status}}' "$1" 2>/dev/null || echo "missing"
}

container_health() {
  docker inspect --format '{{if .State.Health}}{{.State.Health.Status}}{{else}}none{{end}}' "$1" 2>/dev/null || echo "none"
}

restart_service() {
  local service="$1"
  log "restarting service ${service}"
  compose restart "$service" >/dev/null 2>&1 || log "restart of ${service} failed"
}

# service:container pairs with fixed container_name values from docker-compose.yml.
# Sprint 3 monitoring containers are restarted independently; their health is
# not part of API readiness and never blocks API deploy.
for pair in postgres:reels-postgres minio:reels-minio api:reels-api worker:reels-worker caddy:reels-caddy \
  prometheus:reels-prometheus grafana:reels-grafana observer:reels-observer; do
  service="${pair%%:*}"
  container="${pair##*:}"
  state="$(container_state "$container")"
  health="$(container_health "$container")"

  case "$state" in
    running)
      case "$health" in
        healthy|none)
          ;;
        unhealthy)
          log "${container} is unhealthy"
          restart_service "$service"
          ;;
        starting)
          log "${container} health is starting; waiting"
          ;;
        *)
          log "${container} has unexpected health '${health}'"
          ;;
      esac
      ;;
    restarting)
      log "${container} is restarting"
      ;;
    missing|exited|dead|created|paused)
      log "${container} is ${state}; bringing it up"
      if ! compose up -d "$service" >/dev/null 2>&1; then
        log "could not bring up ${service}"
      fi
      ;;
    *)
      log "${container} has unexpected state '${state}'"
      ;;
  esac
done

# If the API container is healthy according to its liveness check, also verify
# readiness (DB, queue, migrations). Restart only after consecutive failures so
# a transient startup does not cause a restart loop.
api_state="$(container_state reels-api)"
api_health="$(container_health reels-api)"
if [[ "$api_state" == "running" && "$api_health" == "healthy" ]]; then
  if compose exec -T api curl -fsS --max-time 10 \
    http://127.0.0.1:3000/health/ready >/dev/null 2>&1; then
    rm -f "$READY_FAILURES_FILE"
  else
    failures=0
    if [[ -f "$READY_FAILURES_FILE" ]]; then
      failures="$(cat "$READY_FAILURES_FILE" 2>/dev/null || echo 0)"
    fi
    failures=$((failures + 1))
    echo "$failures" > "$READY_FAILURES_FILE"
    log "API readiness failed (${failures}/${MAX_READY_FAILURES})"
    if (( failures >= MAX_READY_FAILURES )); then
      log "restarting api after repeated readiness failures"
      restart_service api
      rm -f "$READY_FAILURES_FILE"
    fi
  fi
fi

exit 0
