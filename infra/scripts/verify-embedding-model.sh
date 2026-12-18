#!/bin/sh
# Verify the pinned local embedding artifact inside the API/worker image.
# Called by the deploy agent through:
#   docker compose run --rm -T --no-deps api sh /app/infra/scripts/verify-embedding-model.sh
# The app readiness check (developer implementation) additionally loads the
# model and verifies that it produces 768 dimensions; this script checks the
# on-disk artifact, the model-file checksum and the per-file checksums.
#
# Production format: quantized onnx/model_quantized.onnx (selected by the user
# after VPS measurement 2026-12-18). EMBEDDING_MODEL_SHA256 is the SHA-256 of
# that model file, matching what the local provider verifies.
# EMBEDDING_MODEL_PATH may point to the model directory or directly to the file.
set -eu

model_path="${EMBEDDING_MODEL_PATH:?EMBEDDING_MODEL_PATH is required}"
expected="${EMBEDDING_MODEL_SHA256:?EMBEDDING_MODEL_SHA256 is required}"
selected_file="${EMBEDDING_MODEL_FILE:-onnx/model_quantized.onnx}"
if [ "$selected_file" != "onnx/model_quantized.onnx" ]; then
  echo "verify-embedding-model: EMBEDDING_MODEL_FILE must be the selected quantized file onnx/model_quantized.onnx" >&2
  exit 1
fi

case "$model_path" in
  *.onnx)
    model_file="$model_path"
    model_dir="$(dirname "$model_path")"
    # The artifact root (SHA256SUMS/manifest.json) is normally above onnx/.
    if [ -f "$(dirname "$model_dir")/SHA256SUMS" ]; then
      model_dir="$(dirname "$model_dir")"
    fi
    ;;
  *) model_dir="$model_path" ;;
esac

if [ ! -d "$model_dir" ]; then
  echo "verify-embedding-model: model directory is missing" >&2
  exit 1
fi
if [ ! -f "$model_dir/SHA256SUMS" ]; then
  echo "verify-embedding-model: SHA256SUMS manifest is missing" >&2
  exit 1
fi
if [ ! -f "$model_dir/manifest.json" ]; then
  echo "verify-embedding-model: manifest.json is missing" >&2
  exit 1
fi
if [ ! -f "$model_dir/artifact.lock" ]; then
  echo "verify-embedding-model: artifact.lock is missing" >&2
  exit 1
fi

if [ -z "${model_file:-}" ]; then
  model_file="$model_dir/$selected_file"
fi
if [ ! -f "$model_file" ]; then
  echo "verify-embedding-model: selected model file is missing ($selected_file)" >&2
  exit 1
fi
case "$model_file" in
  "$model_dir/$selected_file"|*/"$selected_file") ;;
  *)
    echo "verify-embedding-model: resolved model file does not match EMBEDDING_MODEL_FILE/manifest" >&2
    exit 1
    ;;
esac

actual="$(sha256sum "$model_file" | cut -d' ' -f1)"
if [ "$actual" != "$expected" ]; then
  echo "verify-embedding-model: model checksum mismatch" >&2
  exit 1
fi

if ! (cd "$model_dir" && sha256sum -c SHA256SUMS >/dev/null); then
  echo "verify-embedding-model: artifact file checksum mismatch" >&2
  exit 1
fi

if ! grep -q "\"sha256\": \"$expected\"" "$model_dir/manifest.json"; then
  echo "verify-embedding-model: manifest.json sha256 mismatch" >&2
  exit 1
fi
if ! grep -q '"dimensions": 768' "$model_dir/manifest.json"; then
  echo "verify-embedding-model: manifest.json dimensions is not 768" >&2
  exit 1
fi
if ! grep -q "\"file\": \"$selected_file\"" "$model_dir/manifest.json"; then
  echo "verify-embedding-model: manifest.json is not the selected quantized model file" >&2
  exit 1
fi

echo "verify-embedding-model: local embedding artifact verified"
