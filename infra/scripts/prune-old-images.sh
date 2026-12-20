#!/usr/bin/env bash
# Root-only local image retention for the Reels Factory VPS.
#
# Removes old local 40-char SHA tags of API_IMAGE and WEB_IMAGE only. Keeps
# state/current, state/previous and every tag passed with --keep. The deploy
# agent and CI never prune images, so old SHA tags accumulate and can fill the
# small root disk (MinIO then returns HTTP 507 on the next seed/deploy).
#
# Dry-run by default: prints what would be removed and changes nothing.
# Use --apply to delete. Never touches containers, volumes, databases, MinIO
# data, backups or images of other repositories; never uses --force.
set -Eeuo pipefail

APP_ROOT="${APP_ROOT:-/opt/reels-factory}"
ENV_FILE="$APP_ROOT/.env"
STATE_DIR="$APP_ROOT/state"
APPLY=0
KEEP=()

usage() {
  cat >&2 <<'EOF'
Usage:
  prune-old-images.sh [--keep <40-char-sha>]... [--apply]

Without --apply it only prints the old API/WEB image tags that would be removed.
--keep adds a tag to keep in addition to state/current and state/previous.
EOF
}

while [[ $# -gt 0 ]]; do
  case "$1" in
    --apply)
      APPLY=1
      shift
      ;;
    --keep)
      [[ $# -ge 2 ]] || {
        echo "--keep needs a 40-char SHA" >&2
        exit 2
      }
      KEEP+=("$2")
      shift 2
      ;;
    --keep=*)
      KEEP+=("${1#*=}")
      shift
      ;;
    -h|--help)
      usage
      exit 0
      ;;
    *)
      echo "unknown argument: $1" >&2
      usage
      exit 2
      ;;
  esac
done

if [[ "${EUID:-$(id -u)}" -ne 0 ]]; then
  echo "prune-old-images: run as root" >&2
  exit 1
fi
[[ -f "$ENV_FILE" ]] || {
  echo "missing $ENV_FILE" >&2
  exit 1
}

current=""
previous=""
[[ -s "$STATE_DIR/current" ]] && current="$(cat "$STATE_DIR/current")"
[[ -s "$STATE_DIR/previous" ]] && previous="$(cat "$STATE_DIR/previous")"
if [[ -z "$current" ]]; then
  echo "state/current is missing or empty; refusing to remove images" >&2
  exit 1
fi

# Read API_IMAGE/WEB_IMAGE without printing .env values.
set -a
# shellcheck disable=SC1090
. "$ENV_FILE"
set +a
: "${API_IMAGE:?API_IMAGE is required in $ENV_FILE}"
: "${WEB_IMAGE:?WEB_IMAGE is required in $ENV_FILE}"

is_keep() {
  local tag="$1"
  local extra
  [[ "$tag" == "$current" || "$tag" == "$previous" ]] && return 0
  for extra in "${KEEP[@]}"; do
    [[ "$tag" == "$extra" ]] && return 0
  done
  return 1
}

mapfile -t tags < <(
  docker image ls --format '{{.Repository}} {{.Tag}}' 2>/dev/null \
    | while read -r repo tag; do
        [[ "$repo" == "$API_IMAGE" || "$repo" == "$WEB_IMAGE" ]] || continue
        [[ "$tag" =~ ^[0-9a-f]{40}$ ]] || continue
        printf '%s:%s\n' "$repo" "$tag"
      done
)

echo "current: ${current}"
echo "previous: ${previous:-none}"
for extra in "${KEEP[@]}"; do
  echo "extra keep: ${extra}"
done

remove=()
for image in "${tags[@]}"; do
  tag="${image##*:}"
  if is_keep "$tag"; then
    echo "keep   ${image}"
    continue
  fi
  if docker ps -a --format '{{.Image}}' 2>/dev/null | grep -Fxq "$image"; then
    echo "keep   ${image} (referenced by a container)"
    continue
  fi
  remove+=("$image")
done

if [[ ${#remove[@]} -eq 0 ]]; then
  echo "no old API/WEB image tags to remove"
else
  echo "candidate old images:"
  printf '  %s\n' "${remove[@]}"
fi

if [[ "$APPLY" -ne 1 ]]; then
  echo "dry-run: nothing removed; review the list and re-run with --apply"
  exit 0
fi

echo "before:"
df -h / | tail -n 2 || true

# No --force: an image still used by a container must not be removed.
for image in "${remove[@]}"; do
  if docker rmi "$image" >/dev/null 2>&1; then
    echo "removed ${image}"
  else
    echo "skip   ${image} (docker rmi failed; likely still in use)"
  fi
done
docker image prune -f >/dev/null 2>&1 || true

echo "after:"
df -h / | tail -n 2 || true
docker system df 2>&1 | sed -n '1,8p' || true
