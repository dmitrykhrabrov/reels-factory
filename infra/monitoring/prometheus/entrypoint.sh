#!/bin/sh
# Prometheus entrypoint for the Reels Factory monitoring stack (Sprint 3).
# Renders the mounted configuration template into /tmp (the mounted file is
# read-only) and starts Prometheus with the retention window from the env.
#
# Allowed inputs are validated to keep the rendered YAML safe:
#   PROMETHEUS_SCRAPE_INTERVAL   e.g. 15s, 1m, 1h (default 15s)
#   PROMETHEUS_RETENTION         e.g. 30d (default 30d)
#   WORKER_METRICS_PORT          digits, default 9464
#   OBSERVER_METRICS_PORT        digits, default 9465
#
# CI calls the same script with --render-only <template> <output>, so the
# config checked by promtool is exactly what Prometheus runs.
set -eu

render() {
  template="$1"
  output="$2"
  scrape="${PROMETHEUS_SCRAPE_INTERVAL:-15s}"
  worker_port="${WORKER_METRICS_PORT:-9464}"
  observer_port="${OBSERVER_METRICS_PORT:-9465}"

  case "$scrape" in
    [0-9]*[smhdw]) ;;
    *)
      echo "prometheus-entrypoint: invalid PROMETHEUS_SCRAPE_INTERVAL" >&2
      exit 1
      ;;
  esac
  case "$worker_port" in
    ''|*[!0-9]*)
      echo "prometheus-entrypoint: WORKER_METRICS_PORT must be numeric" >&2
      exit 1
      ;;
  esac
  case "$observer_port" in
    ''|*[!0-9]*)
      echo "prometheus-entrypoint: OBSERVER_METRICS_PORT must be numeric" >&2
      exit 1
      ;;
  esac

  sed \
    -e "s/__SCRAPE_INTERVAL__/${scrape}/g" \
    -e "s/__WORKER_METRICS_PORT__/${worker_port}/g" \
    -e "s/__OBSERVER_METRICS_PORT__/${observer_port}/g" \
    "$template" > "$output"

  if grep -q '__' "$output"; then
    echo "prometheus-entrypoint: unresolved placeholder in rendered config" >&2
    exit 1
  fi
}

if [ "${1:-}" = "--render-only" ]; then
  render "${2:-/etc/prometheus/prometheus.yml}" "${3:-/tmp/prometheus.yml}"
  exit 0
fi

retention="${PROMETHEUS_RETENTION:-30d}"
case "$retention" in
  [0-9]*[smhdwy]) ;;
  *)
    echo "prometheus-entrypoint: invalid PROMETHEUS_RETENTION" >&2
    exit 1
    ;;
esac

render /etc/prometheus/prometheus.yml /tmp/prometheus.yml
exec /bin/prometheus \
  --config.file=/tmp/prometheus.yml \
  --storage.tsdb.path=/prometheus \
  --storage.tsdb.retention.time="${retention}"
