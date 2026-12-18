#!/usr/bin/env bash
# Fetch the pinned ONNX embedding artifact at IMAGE BUILD time.
#
# Runtime never talks to Hugging Face: the artifact is downloaded only while
# building the API/worker image, at an immutable revision, and is verified
# against a committed SHA-256 before it is copied into the runtime stage. The
# same artifact is used by API and worker (one shared image).
#
# Usage:
#   bash infra/model/fetch-e5-base.sh <lock-file> <out-dir>
#
# To compute the checksum for a new pinned revision (operator/CI, one-off):
#   E5_PRINT_MODEL_SHA_ONLY=1 bash infra/model/fetch-e5-base.sh infra/model/e5-base.lock /tmp/e5-base
#
# The printed value is the SHA-256 of the model file (E5_MODEL_FILE); put it
# into E5_MODEL_SHA256 in the lock file (and into EMBEDDING_MODEL_SHA256 in the
# VPS .env). The script also writes:
#   SHA256SUMS     - sha256 of every downloaded file (relative paths)
#   manifest.json  - model/revision/sha256/dimensions for app readiness
#   artifact.lock  - copy of the lock (public metadata only)
# Never put secrets into the lock file: it contains only public model metadata.
set -Eeuo pipefail

LOCK_FILE="${1:?usage: fetch-e5-base.sh <lock-file> <out-dir>}"
OUT_DIR="${2:?usage: fetch-e5-base.sh <lock-file> <out-dir>}"

# shellcheck disable=SC1090
. "$LOCK_FILE"

: "${E5_MODEL:?E5_MODEL is required in the lock file}"
: "${E5_ARTIFACT_REPOSITORY:?E5_ARTIFACT_REPOSITORY is required in the lock file}"
: "${E5_ARTIFACT_REVISION:?E5_ARTIFACT_REVISION is empty: pin a 40-char commit SHA in the lock file}"
: "${E5_MODEL_FILE:?E5_MODEL_FILE is required in the lock file}"
: "${E5_FILES:?E5_FILES is required in the lock file}"

if [[ ! "$E5_ARTIFACT_REVISION" =~ ^[0-9a-f]{40}$ ]]; then
  echo "fetch-e5-base: E5_ARTIFACT_REVISION must be a 40-char lowercase commit SHA" >&2
  exit 1
fi
case " $E5_FILES " in
  *" $E5_MODEL_FILE "*) ;;
  *)
    echo "fetch-e5-base: E5_MODEL_FILE must be listed in E5_FILES" >&2
    exit 1
    ;;
esac

print_only="${E5_PRINT_MODEL_SHA_ONLY:-0}"
if [[ "$print_only" != "1" ]]; then
  : "${E5_MODEL_SHA256:?E5_MODEL_SHA256 is empty: pin the model-file SHA-256 in the lock file}"
  if [[ ! "$E5_MODEL_SHA256" =~ ^[0-9a-f]{64}$ ]]; then
    echo "fetch-e5-base: E5_MODEL_SHA256 must be a 64-char lowercase SHA-256" >&2
    exit 1
  fi
fi

hf_endpoint="${HF_ENDPOINT:-https://huggingface.co}"
hf_endpoint="${hf_endpoint%/}"

mkdir -p "$OUT_DIR"
rm -f "$OUT_DIR/SHA256SUMS" "$OUT_DIR/SHA256SUMS.tmp" "$OUT_DIR/manifest.json" "$OUT_DIR/artifact.lock"

for file in $E5_FILES; do
  dest="$OUT_DIR/$file"
  mkdir -p "$(dirname "$dest")"
  url="${hf_endpoint}/${E5_ARTIFACT_REPOSITORY}/resolve/${E5_ARTIFACT_REVISION}/${file}"
  echo "fetch-e5-base: downloading ${file} at pinned revision"
  curl -fsSL --retry 3 --retry-delay 2 --connect-timeout 30 -o "$dest" "$url"
done

# Canonical manifest: one line per file, relative path, sorted by path.
(
  cd "$OUT_DIR"
  for file in $E5_FILES; do
    sha256sum "$file"
  done | LC_ALL=C sort -k 2 > SHA256SUMS.tmp
  mv SHA256SUMS.tmp SHA256SUMS
)

model_sha="$(sha256sum "$OUT_DIR/$E5_MODEL_FILE" | cut -d' ' -f1)"

if [[ "$print_only" == "1" ]]; then
  printf 'model_sha256=%s\n' "$model_sha"
  printf 'model=%s\nartifact_repository=%s\nartifact_revision=%s\nmodel_file=%s\n' \
    "$E5_MODEL" "$E5_ARTIFACT_REPOSITORY" "$E5_ARTIFACT_REVISION" "$E5_MODEL_FILE"
  exit 0
fi

if [[ "$model_sha" != "$E5_MODEL_SHA256" ]]; then
  echo "fetch-e5-base: model checksum mismatch; refusing to bake the artifact" >&2
  exit 1
fi

# Public metadata only (no secrets): lets the runtime verify which artifact the
# image was built from. The app reads manifest.json (model/revision/sha256/dimensions).
printf '{\n  "model": "%s",\n  "revision": "%s",\n  "sha256": "%s",\n  "dimensions": 768,\n  "file": "%s"\n}\n' \
  "$E5_MODEL" "$E5_ARTIFACT_REVISION" "$model_sha" "$E5_MODEL_FILE" > "$OUT_DIR/manifest.json"
cp "$LOCK_FILE" "$OUT_DIR/artifact.lock"
echo "fetch-e5-base: artifact verified (${E5_ARTIFACT_REVISION})"
