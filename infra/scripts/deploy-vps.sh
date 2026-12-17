#!/usr/bin/env bash
# Root-only VPS deploy agent, installed as /usr/local/sbin/reels-deploy.
# Invoked by the deploy user through a narrowly restricted sudo rule:
#   sudo -n /usr/local/sbin/reels-deploy deploy <40-char-sha>
#   sudo -n /usr/local/sbin/reels-deploy rollback <40-char-sha>
#   sudo -n /usr/local/sbin/reels-deploy current
# The deploy user itself is not in the docker group and cannot read .env.
#
# Responsibilities:
#   - pull immutable GHCR images by SHA;
#   - start PostgreSQL and MinIO and create the private RAG bucket (idempotent,
#     no public policy, credentials stay in the root-only env);
#   - run forward-only migrations and idempotent seed with the new image before
#     switching traffic;
#   - recreate the stack, wait for health, verify /health/ready inside the API;
#   - automatically roll back to the previous image tag if the new stack fails;
#   - keep current/previous tags in root-only state.
# Migrations are never rolled back automatically. If a new migration is not
# backwards compatible with the old image, image rollback cannot fix it; restore
# a verified DB backup manually (see infra/RUNBOOK.md).
set -Eeuo pipefail

APP_ROOT="${APP_ROOT:-/opt/reels-factory}"
ENV_FILE="$APP_ROOT/.env"
COMPOSE_FILE="$APP_ROOT/docker-compose.yml"
STATE_DIR="$APP_ROOT/state"
CURRENT_FILE="$STATE_DIR/current"
PREVIOUS_FILE="$STATE_DIR/previous"
HISTORY_FILE="$STATE_DIR/history.log"
PROJECT="${COMPOSE_PROJECT:-reels-factory}"
LOCK_FILE="${LOCK_FILE:-/run/lock/reels-deploy.lock}"

TAG=""
UP_ATTEMPTED=0

umask 077

log() {
  printf '%s reels-deploy: %s\n' "$(date -u +%Y-%m-%dT%H:%M:%SZ)" "$*" >&2
}

die() {
  log "ERROR: $*"
  exit 1
}

usage() {
  cat >&2 <<'EOF'
Usage:
  reels-deploy deploy <40-char-sha>
  reels-deploy rollback [40-char-sha]
  reels-deploy current
  reels-deploy start
  reels-deploy stop
EOF
}

validate_sha() {
  local sha="${1:-}"
  if [[ ! "$sha" =~ ^[0-9a-f]{40}$ ]]; then
    die "image tag must be a full 40-char lowercase git SHA"
  fi
}

require_root() {
  if [[ "${EUID:-$(id -u)}" -ne 0 ]]; then
    die "must run as root"
  fi
}

acquire_lock() {
  mkdir -p "$(dirname "$LOCK_FILE")"
  exec 9>"$LOCK_FILE"
  flock -n 9 || die "another deploy/rollback is already running"
}

load_env() {
  [[ -f "$ENV_FILE" ]] || die "$ENV_FILE is missing; prepare it per infra/RUNBOOK.md"
  [[ -f "$COMPOSE_FILE" ]] || die "$COMPOSE_FILE is missing; run bootstrap first"

  local perms
  perms="$(stat -c '%a' "$ENV_FILE" 2>/dev/null || true)"
  if [[ "$perms" != "600" && "$perms" != "400" ]]; then
    log "WARNING: $ENV_FILE has mode ${perms:-unknown}; expected 600 or 400"
  fi

  # shellcheck disable=SC1090
  set -a
  . "$ENV_FILE"
  set +a

  : "${API_IMAGE:?API_IMAGE is required in $ENV_FILE}"
  : "${WEB_IMAGE:?WEB_IMAGE is required in $ENV_FILE}"
  : "${DOMAIN:?DOMAIN is required in $ENV_FILE}"
  : "${POSTGRES_DB:?POSTGRES_DB is required in $ENV_FILE}"
  : "${POSTGRES_USER:?POSTGRES_USER is required in $ENV_FILE}"
  : "${POSTGRES_PASSWORD:?POSTGRES_PASSWORD is required in $ENV_FILE}"
}

compose() {
  IMAGE_TAG="$TAG" docker compose \
    --project-name "$PROJECT" \
    --project-directory "$APP_ROOT" \
    --env-file "$ENV_FILE" \
    -f "$COMPOSE_FILE" \
    "$@"
}

atomic_write() {
  local file="$1" value="$2" tmp
  tmp="${file}.tmp.$$"
  printf '%s\n' "$value" > "$tmp"
  chmod 600 "$tmp"
  mv -f "$tmp" "$file"
}

record_history() {
  local action="$1" value="$2" result="$3"
  mkdir -p "$STATE_DIR"
  printf '%s action=%s tag=%s result=%s\n' \
    "$(date -u +%Y-%m-%dT%H:%M:%SZ)" "$action" "$value" "$result" >> "$HISTORY_FILE"
  chmod 600 "$HISTORY_FILE" 2>/dev/null || true
}

wait_ready() {
  local attempt
  for attempt in 1 2 3 4 5 6 7 8 9 10 11 12 13 14 15; do
    if compose exec -T api curl -fsS --max-time 5 \
      http://127.0.0.1:3000/health/ready >/dev/null 2>&1; then
      return 0
    fi
    sleep 2
  done
  return 1
}

ensure_images_local() {
  if docker image inspect "${API_IMAGE}:${TAG}" >/dev/null 2>&1 \
    && docker image inspect "${WEB_IMAGE}:${TAG}" >/dev/null 2>&1; then
    return 0
  fi
  log "images for ${TAG} are not local; pulling"
  compose pull api worker caddy || return 1
}

pull_stack_images() {
  compose pull postgres api worker caddy minio || return 1
  # minio-init is profile-gated; pull it explicitly for the one-shot bucket step.
  compose --profile init pull minio-init || return 1
}

ensure_object_storage() {
  # Explicit checks are required: this function runs from a conditional context
  # where Bash's errexit is disabled.
  compose up -d --wait --wait-timeout 120 postgres minio || return 1
  # Idempotent private bucket creation/check. Output is suppressed so neither
  # the bucket policy nor any client diagnostics reach CI logs.
  compose --profile init run --rm --no-deps -T minio-init >/dev/null || return 1
}

migrate_and_seed() {
  # PostgreSQL and MinIO were already started and the bucket checked by
  # ensure_object_storage. stdout is suppressed to keep app/seed output out of
  # CI logs; stderr and the exit status remain visible. Scripts must be
  # idempotent and must not print secret values.
  compose run --rm -T --no-deps api pnpm --filter ./apps/api db:migrate >/dev/null || return 1
  compose run --rm -T --no-deps api pnpm --filter ./apps/api db:seed >/dev/null || return 1
}

# switch_tag <tag> <migrate|no-migrate> <pull|no-pull>
# Returns 0 only when the stack is running and /health/ready succeeds.
switch_tag() {
  local tag="$1" mode="$2" fetch_mode="$3"
  TAG="$tag"
  UP_ATTEMPTED=0

  if [[ "$fetch_mode" == "pull" ]]; then
    pull_stack_images || {
      log "image pull failed for ${tag}; current containers were not switched"
      return 1
    }
  else
    ensure_images_local || {
      log "image pull failed for ${tag}; current containers were not switched"
      return 1
    }
  fi

  log "ensuring PostgreSQL and MinIO object storage for ${tag}"
  ensure_object_storage || {
    log "object storage init failed for ${tag}; stack was not switched"
    return 1
  }

  if [[ "$mode" == "migrate" ]]; then
    log "running migrations and idempotent seed for ${tag}"
    migrate_and_seed || {
      log "migration/seed failed for ${tag}; stack was not switched"
      return 1
    }
  fi

  log "starting stack for ${tag}"
  UP_ATTEMPTED=1
  if ! compose up -d --remove-orphans --wait --wait-timeout 240; then
    log "stack did not become healthy for ${tag}"
    return 1
  fi
  if ! wait_ready; then
    log "API /health/ready failed for ${tag}"
    return 1
  fi
  return 0
}

do_deploy() {
  local target="$1" previous="" up_attempted=0
  validate_sha "$target"
  acquire_lock
  load_env
  if [[ -s "$CURRENT_FILE" ]]; then
    previous="$(cat "$CURRENT_FILE")"
  fi

  log "deploying ${target} (previous: ${previous:-none})"
  if switch_tag "$target" migrate pull; then
    up_attempted="$UP_ATTEMPTED"
    atomic_write "$CURRENT_FILE" "$target"
    if [[ -n "$previous" ]]; then
      atomic_write "$PREVIOUS_FILE" "$previous"
    fi
    record_history deploy "$target" success
    log "deploy OK: ${target}"
    return 0
  fi

  up_attempted="$UP_ATTEMPTED"
  log "deploy FAILED: ${target}"
  record_history deploy "$target" failed

  if [[ "$up_attempted" == "1" && -n "$previous" && "$previous" != "$target" ]]; then
    log "automatic rollback to previous tag ${previous}"
    if switch_tag "$previous" no-migrate no-pull; then
      atomic_write "$CURRENT_FILE" "$previous"
      atomic_write "$PREVIOUS_FILE" "$target"
      record_history rollback "$previous" success
      log "automatic rollback OK: running ${previous}"
    else
      record_history rollback "$previous" failed
      log "automatic rollback FAILED; manual recovery required"
    fi
  elif [[ "$up_attempted" == "0" ]]; then
    log "stack was not switched; previous containers are unchanged"
  else
    log "no previous tag available; manual recovery required"
  fi
  return 1
}

do_rollback() {
  local target="${1:-}" previous="" old="" current=""
  acquire_lock
  load_env
  if [[ -z "$target" && -s "$PREVIOUS_FILE" ]]; then
    target="$(cat "$PREVIOUS_FILE")"
  fi
  validate_sha "$target"
  if [[ -s "$CURRENT_FILE" ]]; then
    old="$(cat "$CURRENT_FILE")"
  fi
  current="$target"

  log "rolling back to ${current} (current: ${old:-none})"
  if switch_tag "$current" no-migrate no-pull; then
    atomic_write "$CURRENT_FILE" "$current"
    if [[ -n "$old" && "$old" != "$current" ]]; then
      atomic_write "$PREVIOUS_FILE" "$old"
    fi
    record_history rollback "$current" success
    log "rollback OK: running ${current}"
    return 0
  fi
  record_history rollback "$current" failed
  log "rollback FAILED"
  return 1
}

do_start() {
  acquire_lock
  load_env
  [[ -s "$CURRENT_FILE" ]] || die "no current deployment state; deploy first"
  TAG="$(cat "$CURRENT_FILE")"
  log "starting current deployment ${TAG} (no migrations)"
  ensure_object_storage || die "PostgreSQL/MinIO object storage did not come up"
  compose up -d --remove-orphans --wait --wait-timeout 240
  wait_ready || die "API /health/ready failed after start"
  log "start OK: ${TAG}"
}

do_stop() {
  acquire_lock
  load_env
  if [[ -s "$CURRENT_FILE" ]]; then
    TAG="$(cat "$CURRENT_FILE")"
  fi
  TAG="${TAG:-local}"
  log "stopping stack (volumes are preserved)"
  compose down --remove-orphans
}

print_current() {
  if [[ -s "$CURRENT_FILE" ]]; then
    cat "$CURRENT_FILE"
    return 0
  fi
  log "no current deployment state"
  return 1
}

main() {
  require_root
  local action="${1:-}"
  case "$action" in
    deploy)
      do_deploy "${2:-}"
      ;;
    rollback)
      do_rollback "${2:-}"
      ;;
    current)
      print_current
      ;;
    start)
      do_start
      ;;
    stop)
      do_stop
      ;;
    *)
      usage
      exit 2
      ;;
  esac
}

main "$@"
