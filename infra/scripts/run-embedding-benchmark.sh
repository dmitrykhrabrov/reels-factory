#!/usr/bin/env bash
# Diagnostic benchmark for choosing fp32 vs quantized e5-base on the VPS.
#
# SAFETY: no production impact.
#   - builds its own throw-away images (reels-factory-embed-bench:fp32|quantized)
#     from infra/Dockerfile.embedding-bench; never pulls/pushes GHCR app images;
#   - runs one short-lived container per variant with --rm, no ports, no
#     volumes, --network none, --read-only (tmpfs only), CPU/RAM/PID limits;
#   - never reads .env, never touches api/worker/Postgres/MinIO/Caddy or their
#     volumes; removes its images on exit (report files stay in /tmp).
#
# Run as root from the VPS provider console (deploy user is not in the docker
# group). Example:
#   sudo bash /root/reels-infra/scripts/run-embedding-benchmark.sh
# Optional env:
#   BENCH_MEMORY=2048m BENCH_CPUS=2 BENCH_QUERY_ITERS=30 BENCH_PASSAGE_ITERS=10
#   BENCH_REPORT_DIR=/tmp/reels-embedding-bench  BENCH_READONLY=1
#
# The script prints image sizes and the benchmark JSON for both variants. It
# does not choose the format and does not modify infra/model/e5-base.lock.
set -Eeuo pipefail

SCRIPT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
INFRA_DIR="${INFRA_DIR:-$(cd -- "$SCRIPT_DIR/.." && pwd)}"
DOCKERFILE="$INFRA_DIR/Dockerfile.embedding-bench"
BENCH_SCRIPT="$INFRA_DIR/scripts/embedding-benchmark.cjs"

REVISION="1ec9243030a27d1a115d5c340572074c125b58b2"
REPO="Xenova/multilingual-e5-base"
FP32_FILE="onnx/model.onnx"
FP32_SHA="84a4d426f7e87a6bf5bf195f0bae2c4a7d15f675b23ca96f42fab8326d7a77aa"
QUANT_FILE="onnx/model_quantized.onnx"
QUANT_SHA="df7a9a29309e3ad491e1783adf8baee710262cc06079c7cbab63c630277fac94"
TOKENIZER_SHA="62c24cdc13d4c9952d63718d6c9fa4c287974249e16b7ade6d5a85e7bbb75626"

MEMORY="${BENCH_MEMORY:-2048m}"
CPUS="${BENCH_CPUS:-2}"
PIDS_LIMIT="${BENCH_PIDS_LIMIT:-256}"
QUERY_ITERS="${BENCH_QUERY_ITERS:-30}"
PASSAGE_ITERS="${BENCH_PASSAGE_ITERS:-10}"
THREADS="${BENCH_THREADS:-2}"
READONLY="${BENCH_READONLY:-1}"

[[ -f "$DOCKERFILE" ]] || { echo "bench: missing $DOCKERFILE" >&2; exit 1; }
[[ -f "$BENCH_SCRIPT" ]] || { echo "bench: missing $BENCH_SCRIPT" >&2; exit 1; }
command -v docker >/dev/null 2>&1 || { echo "bench: docker is not installed" >&2; exit 1; }
if ! docker info >/dev/null 2>&1; then
  echo "bench: cannot use the Docker daemon; run as root from the VPS console (deploy user is not in the docker group)" >&2
  exit 1
fi

REPORT_DIR="${BENCH_REPORT_DIR:-$(mktemp -d /tmp/reels-embedding-bench.XXXXXX)}"
mkdir -p "$REPORT_DIR"
chmod 700 "$REPORT_DIR"

IMAGES=()
cleanup() {
  for image in "${IMAGES[@]:-}"; do
    [[ -n "$image" ]] && docker image rm -f "$image" >/dev/null 2>&1 || true
  done
}
trap cleanup EXIT

run_variant() {
  local variant="$1" model_file="$2" model_sha="$3" image="reels-factory-embed-bench:$1"
  local name="reels-embed-bench-$variant"
  local report="$REPORT_DIR/$variant.json"
  local error_log="$REPORT_DIR/$variant.stderr"
  IMAGES+=("$image")

  echo "bench: building diagnostic image for ${variant} (separate tag ${image})"
  docker build \
    -f "$DOCKERFILE" \
    --build-arg "E5_VARIANT=${variant}" \
    --build-arg "E5_ARTIFACT_REPOSITORY=${REPO}" \
    --build-arg "E5_ARTIFACT_REVISION=${REVISION}" \
    --build-arg "E5_MODEL_FILE=${model_file}" \
    --build-arg "E5_MODEL_SHA256=${model_sha}" \
    --build-arg "E5_TOKENIZER_SHA256=${TOKENIZER_SHA}" \
    -t "$image" \
    "$INFRA_DIR"

  local image_bytes
  image_bytes="$(docker image inspect --format '{{.Size}}' "$image")"
  {
    echo "variant=${variant}"
    echo "image=${image}"
    echo "image_size_bytes=${image_bytes}"
    echo "image_size_mib=$(( (image_bytes + 524287) / 1048576 ))"
    echo "model_file=${model_file}"
    echo "model_sha256=${model_sha}"
    echo "revision=${REVISION}"
  } > "$REPORT_DIR/$variant.image.txt"
  echo "bench: ${variant} image size: $(( (image_bytes + 524287) / 1048576 )) MiB"

  docker rm -f "$name" >/dev/null 2>&1 || true
  local run_args=(
    --rm --name "$name"
    --memory "$MEMORY" --memory-swap "$MEMORY"
    --cpus "$CPUS"
    --pids-limit "$PIDS_LIMIT"
    --network none
    --security-opt no-new-privileges:true
    --cap-drop ALL
    -e "BENCH_LABEL=${variant}"
    -e "BENCH_MODEL_DIR=/bench/model"
    -e "BENCH_MODEL_FILE=${model_file}"
    -e "BENCH_THREADS=${THREADS}"
    -e "BENCH_QUERY_ITERS=${QUERY_ITERS}"
    -e "BENCH_PASSAGE_ITERS=${PASSAGE_ITERS}"
  )
  if [[ "$READONLY" == "1" ]]; then
    run_args+=(--read-only --tmpfs /tmp:rw,noexec,nosuid,size=128m)
  fi

  echo "bench: running ${variant} (memory=${MEMORY}, cpus=${CPUS}, network=none, no ports/volumes)"
  if docker run "${run_args[@]}" "$image" > "$report" 2> "$error_log"; then
    echo "bench: ${variant} OK -> ${report}"
  else
    local exit_code=$?
    echo "bench: ${variant} FAILED (exit ${exit_code}); stderr: ${error_log}" >&2
    sed -n '1,20p' "$error_log" >&2 || true
    return 0
  fi
  cat "$report"
}

run_variant fp32 "$FP32_FILE" "$FP32_SHA"
run_variant quantized "$QUANT_FILE" "$QUANT_SHA"

echo "bench: report directory: ${REPORT_DIR}"
echo "bench: to preview: sed -n '1,200p' ${REPORT_DIR}/fp32.json ${REPORT_DIR}/quantized.json"
echo "bench: production images/containers/volumes were not touched; diagnostic images are removed on exit."
