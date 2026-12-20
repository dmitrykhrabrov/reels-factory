#!/usr/bin/env bash
# Root-only, read-only diagnostics for a full root filesystem and MinIO HTTP 507
# (insufficient storage). Run from the VPS root console:
#   bash disk-report.sh
# Optional: APP_ROOT=/opt/reels-factory bash disk-report.sh
#
# Prints sizes/statuses/relevant log lines only. It never deletes anything and
# never prints .env values or S3/MinIO credentials. The deploy user cannot run
# this script fully: it is not in the docker group and cannot read state/current.
set -Eeuo pipefail

APP_ROOT="${APP_ROOT:-/opt/reels-factory}"
STATE_DIR="$APP_ROOT/state"

if [[ "${EUID:-$(id -u)}" -ne 0 ]]; then
  echo "disk-report: run as root (docker and /var/lib/docker are root-only)" >&2
  exit 1
fi

section() {
  printf '\n===== %s =====\n' "$*"
}

if ! command -v docker >/dev/null 2>&1; then
  echo "disk-report: docker CLI is not installed" >&2
  exit 1
fi

section "host"
date -u
hostname 2>/dev/null || true
printf 'vCPU: '
nproc
free -m
printf 'kernel: '
uname -r

section "filesystems"
df -hT / /var/lib/docker "$APP_ROOT" /tmp 2>&1 || true
df -i / 2>&1 || true
lsblk -o NAME,SIZE,TYPE,FSTYPE,LABEL,MOUNTPOINT 2>&1 || true
findmnt -no SOURCE,FSTYPE,SIZE,USED,AVAIL,USE%,TARGET / /var/lib/docker 2>/dev/null || true

section "deployment state"
for f in "$STATE_DIR/current" "$STATE_DIR/previous"; do
  if [[ -f "$f" ]]; then
    printf '%s: ' "$(basename "$f")"
    cat "$f"
  fi
done
if [[ -f "$STATE_DIR/history.log" ]]; then
  tail -n 20 "$STATE_DIR/history.log" 2>/dev/null || true
fi

section "docker system df"
docker info --format 'DockerRootDir={{.DockerRootDir}}' 2>&1 || true
docker system df 2>&1 || true
docker system df -v 2>&1 || true

section "images"
docker image ls --format '{{.Repository}}:{{.Tag}}\t{{.ID}}\t{{.Size}}\t{{.CreatedAt}}' 2>&1 \
  | sort -t$'\t' -k3,3h 2>/dev/null || true

section "volumes"
docker volume ls 2>&1 || true
while IFS= read -r volume; do
  [[ -n "$volume" ]] || continue
  mountpoint="$(docker volume inspect -f '{{.Mountpoint}}' "$volume" 2>/dev/null || true)"
  if [[ -n "$mountpoint" && -d "$mountpoint" ]]; then
    printf '%s\t%s\t' "$volume" "$mountpoint"
    du -sh "$mountpoint" 2>/dev/null | awk '{print $1}' || echo '?'
  fi
done < <(docker volume ls -q 2>/dev/null || true)

section "docker directory sizes"
du -sh /var/lib/docker/* 2>/dev/null | sort -h || true
# Deleted-but-open files can hide used space from du.
if command -v lsof >/dev/null 2>&1; then
  echo '-- deleted-but-open files (top 40) --'
  lsof +L1 2>/dev/null | head -n 40 || true
else
  echo 'lsof is not installed; deleted-but-open files were not checked'
fi

section "minio"
if docker inspect reels-minio >/dev/null 2>&1; then
  docker ps --filter name='^/reels-minio$' \
    --format 'table {{.Names}}\t{{.Status}}\t{{.Image}}' 2>&1 || true
  docker inspect reels-minio --format \
    'status={{.State.Status}} health={{if .State.Health}}{{.State.Health.Status}}{{else}}none{{end}} restarts={{.RestartCount}} oom={{.State.OOMKilled}} image={{.Config.Image}}' \
    2>&1 || true
  docker inspect reels-minio --format \
    '{{range .Mounts}}mount type={{.Type}} name={{.Name}} source={{.Source}} destination={{.Destination}}{{println}}{{end}}' \
    2>&1 || true
  echo '-- minio logs (filtered; last 80 matching lines) --'
  docker logs --tail 300 reels-minio 2>&1 \
    | grep -iE 'space|full|507|insufficient|quota|no space left|error' \
    | tail -n 80 || true
  echo '-- minio data size inside the container --'
  docker exec reels-minio sh -c 'du -sh /bitnami/minio/data 2>/dev/null || true' 2>&1 || true

  # Bucket quota is not configured by this repository. Check it only when the
  # MinIO image has mc; credentials are used inside the container and not printed.
  bucket="$(docker inspect reels-api --format '{{range .Config.Env}}{{println .}}{{end}}' 2>/dev/null \
    | sed -n 's/^S3_BUCKET=//p' | head -n 1 || true)"
  bucket="${bucket:-reels-rag}"
  docker exec reels-minio sh -c '
    if ! command -v mc >/dev/null 2>&1; then
      echo "mc is not present in the minio image; bucket quota was not checked"
      exit 0
    fi
    if ! mc alias set local http://127.0.0.1:9000 "$MINIO_ROOT_USER" "$MINIO_ROOT_PASSWORD" >/dev/null 2>&1; then
      echo "mc alias failed (credentials not printed); bucket quota was not checked"
      exit 0
    fi
    echo "-- mc admin info --"
    mc admin info local 2>&1 | head -n 40 || true
    echo "-- mc quota info --"
    mc quota info "local/$1" 2>&1 || true
  ' sh "$bucket" 2>&1 || true
else
  echo 'container reels-minio not found'
fi

section "container log sizes"
du -sh /var/lib/docker/containers/*/*-json.log 2>/dev/null | sort -h | tail -n 20 || true

section "other consumers"
du -sh /var/log /var/cache "$APP_ROOT" 2>/dev/null | sort -h || true
journalctl --disk-usage 2>&1 || true
df -h / 2>&1 || true
