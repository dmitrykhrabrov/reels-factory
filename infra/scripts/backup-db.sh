#!/usr/bin/env bash
# Root-only PostgreSQL backup for Sprint 1 (no object storage/files in S1).
# Installed as /usr/local/sbin/reels-backup and run daily by
# reels-backup.timer. Dumps with pg_dump custom format, verifies the archive
# with pg_restore --list, writes SHA-256, keeps 14 days of daily dumps.
# Offsite/encrypted copies and the 7d/4w/3m policy are later increments
# (docs/architecture.md §12); restore procedure: infra/RUNBOOK.md.
set -Eeuo pipefail

APP_ROOT="${APP_ROOT:-/opt/reels-factory}"
STATE_DIR="$APP_ROOT/state"
BACKUP_DIR="$APP_ROOT/backups"
PROJECT="${COMPOSE_PROJECT:-reels-factory}"
MAX_AGE_DAYS="${BACKUP_MAX_AGE_DAYS:-14}"
LOCK_FILE="${LOCK_FILE:-/run/lock/reels-deploy.lock}"

umask 077

log() {
  printf '%s reels-backup: %s\n' "$(date -u +%Y-%m-%dT%H:%M:%SZ)" "$*"
}

die() {
  log "ERROR: $*"
  exit 1
}

cd "$APP_ROOT" || die "$APP_ROOT is missing"
[[ -f "$APP_ROOT/.env" ]] || die "$APP_ROOT/.env is missing"
[[ -f "$APP_ROOT/docker-compose.yml" ]] || die "$APP_ROOT/docker-compose.yml is missing"

# Do not create a dump while deploy/migrations or the watchdog are working.
mkdir -p "$(dirname "$LOCK_FILE")"
exec 9>"$LOCK_FILE"
flock -n 9 || {
  log "deploy/watchdog is running; backup skipped"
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

mkdir -p "$BACKUP_DIR"
chmod 700 "$BACKUP_DIR"

stamp="$(date -u +%Y%m%dT%H%M%SZ)"
tmp="$(mktemp "$BACKUP_DIR/.reels-${stamp}.XXXXXX.part")"
final="$BACKUP_DIR/reels-${stamp}.dump"
cleanup() {
  rm -f "$tmp"
}
trap cleanup EXIT

log "dumping database"
if ! compose exec -T postgres sh -c 'pg_dump -U "$POSTGRES_USER" -d "$POSTGRES_DB" -Fc' > "$tmp"; then
  die "pg_dump failed"
fi

# Verify that the archive is readable; pg_restore reads it from stdin.
if ! compose exec -T postgres pg_restore --list < "$tmp" >/dev/null; then
  die "backup archive verification failed"
fi

mv "$tmp" "$final"
chmod 600 "$final"
sha256sum "$final" > "${final}.sha256"
chmod 600 "${final}.sha256"
trap - EXIT

# Daily retention. Weekly/monthly copies and offsite storage are not part of S1.
find "$BACKUP_DIR" -maxdepth 1 -type f -name 'reels-*.dump' -mtime +"$MAX_AGE_DAYS" -print -delete \
  | while read -r old; do log "removed old backup $(basename "$old")"; done
find "$BACKUP_DIR" -maxdepth 1 -type f -name 'reels-*.dump.sha256' -mtime +"$MAX_AGE_DAYS" -delete

log "backup OK: $(basename "$final") ($(stat -c '%s' "$final") bytes)"
