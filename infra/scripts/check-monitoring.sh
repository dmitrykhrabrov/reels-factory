#!/usr/bin/env bash
# Static validation of the Sprint 3 monitoring stack (Day 33).
# Used by CI verify. No production secrets are needed or accepted: the compose
# file is rendered with dummy CI-only values into a temporary directory.
#
# Checks:
#   - Prometheus template renders and passes `promtool check config`;
#   - Grafana provisioning YAML parses and the dashboard JSON is valid;
#   - Compose config includes prometheus, grafana and a separate observer, with
#     no published ports for them, no Redis/ClickHouse/Alertmanager, volumes
#     prometheus_data/grafana_data, and an observer that does not receive
#     LLM_API_KEY/OPENAI_API_KEY/S3 credentials;
#   - Caddyfile blocks /metrics, /api/metrics and /api/v1/internal/* and routes
#     /monitoring/ to Grafana.
set -Eeuo pipefail

REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
TMP="$(mktemp -d)"
cleanup() {
  rm -rf "$TMP"
}
trap cleanup EXIT

PROM_VERSION="v2.53.2"

echo "check-monitoring: render Prometheus config"
mkdir -p "$TMP/prom"
cp "$REPO_ROOT/infra/monitoring/prometheus/prometheus.yml" "$TMP/prom/prometheus.yml"
PROMETHEUS_SCRAPE_INTERVAL=15s WORKER_METRICS_PORT=9464 OBSERVER_METRICS_PORT=9465 \
  sh "$REPO_ROOT/infra/monitoring/prometheus/entrypoint.sh" \
  --render-only "$TMP/prom/prometheus.yml" "$TMP/prom/rendered.yml"
grep -q 'job_name: api' "$TMP/prom/rendered.yml"
grep -q 'job_name: worker' "$TMP/prom/rendered.yml"
grep -q 'job_name: observer' "$TMP/prom/rendered.yml"
grep -q 'worker:9464' "$TMP/prom/rendered.yml"
grep -q 'observer:9465' "$TMP/prom/rendered.yml"
if grep -q '__' "$TMP/prom/rendered.yml"; then
  echo "check-monitoring: unresolved placeholder in Prometheus config" >&2
  exit 1
fi

echo "check-monitoring: promtool check config"
docker run --rm --entrypoint /bin/promtool \
  -v "$TMP/prom:/tmp:ro" "prom/prometheus:${PROM_VERSION}" \
  check config /tmp/rendered.yml

echo "check-monitoring: Grafana provisioning and dashboard syntax"
if command -v ruby >/dev/null 2>&1; then
  ruby -ryaml -e '
    ARGV.each do |file|
      YAML.load_file(file)
      puts "yaml ok: #{file}"
    end
  ' \
    "$REPO_ROOT/infra/monitoring/grafana/provisioning/datasources/prometheus.yml" \
    "$REPO_ROOT/infra/monitoring/grafana/provisioning/dashboards/dashboards.yml"
else
  echo "check-monitoring: ruby is not installed; YAML parse skipped (CI installs it)" >&2
fi
if command -v jq >/dev/null 2>&1; then
  jq -e '.panels | length > 0' "$REPO_ROOT/infra/monitoring/grafana/dashboards/reels-factory.json" >/dev/null
  jq -e '.panels[].targets[]? | select(.datasource.uid == "reels-prometheus")' \
    "$REPO_ROOT/infra/monitoring/grafana/dashboards/reels-factory.json" >/dev/null
else
  echo "check-monitoring: jq is not installed; dashboard JSON check skipped" >&2
fi

echo "check-monitoring: compose config with dummy CI-only values"
mkdir -p "$TMP/compose"
cp "$REPO_ROOT/infra/docker-compose.yml" "$TMP/compose/docker-compose.yml"
cp -R "$REPO_ROOT/infra/monitoring" "$TMP/compose/monitoring"
cp -R "$REPO_ROOT/infra/postgres" "$TMP/compose/postgres"
cat > "$TMP/compose/.env" <<'EOF'
DOMAIN=ci.example.test
API_IMAGE=ghcr.io/ci/reels-api
WEB_IMAGE=ghcr.io/ci/reels-web
IMAGE_TAG=0000000000000000000000000000000000000000
POSTGRES_DB=reels_ci
POSTGRES_USER=reels_ci
POSTGRES_PASSWORD=ci-only-not-a-secret
S3_ACCESS_KEY_ID=ci-only
S3_SECRET_ACCESS_KEY=ci-only-not-a-secret
GRAFANA_ADMIN_USER=owner
GRAFANA_ADMIN_PASSWORD=ci-only-not-a-secret
GRAFANA_ROOT_URL=https://ci.example.test/monitoring/
MONITORING_AGENT_TOKEN=ci-only-agent-token
OBSERVER_SERVICE_TOKEN=ci-only-observer-token
OBSERVER_DATABASE_URL=postgresql://observer:ci-only@postgres:5432/reels_ci
TELEGRAM_BOT_TOKEN=ci-only-bot-token
TELEGRAM_CHAT_ID=ci-only-chat
EOF
docker compose \
  --project-directory "$TMP/compose" \
  -f "$TMP/compose/docker-compose.yml" \
  --env-file "$TMP/compose/.env" \
  config --format json > "$TMP/compose/config.json"

jq -e '
  (.services | has("prometheus") and has("grafana") and has("observer")
    and has("api") and has("worker") and has("postgres") and has("minio") and has("caddy"))
  and ([.services[] | select((.image // "") | test("redis|clickhouse|alertmanager"; "i"))] | length == 0)
  and ([.services | to_entries[]
        | select(.key == "prometheus" or .key == "grafana" or .key == "observer")
        | ((.value.ports // []) | length)] | add == 0)
  and ((.volumes | has("prometheus_data")) and (.volumes | has("grafana_data")))
  and (.services.prometheus.volumes | map(.target) | index("/etc/prometheus/prometheus.yml") != null)
  and (.services.grafana.volumes | map(.target) | index("/etc/grafana/provisioning") != null)
  and (.services.observer.command | join(" ") | contains("start:observer"))
  and (.services.observer.environment.OBSERVER_HEALTH_PORT == "3003")
  and (.services.observer.environment.OBSERVER_METRICS_PORT == "9465")
  and ((.services.observer.extra_hosts // []) | tostring | contains("api.telegram.org"))
  and ((.services.api.extra_hosts // []) | length == 0)
  and (.services.api.environment.PORT == "3000")
  and (.services.api.environment.PROMETHEUS_URL == "http://prometheus:9090")
  and (.services.api.environment.EMBEDDING_MODEL_FILE == "onnx/model_quantized.onnx")
  and (.services.worker.environment.EMBEDDING_MODEL_FILE == "onnx/model_quantized.onnx")
  and ((.services.observer.environment | has("EMBEDDING_MODEL_FILE")) | not)
  and (.services.observer.environment | has("OBSERVER_DATABASE_URL"))
  and (.services.observer.environment | has("MONITORING_AGENT_TOKEN"))
  and (.services.observer.environment | has("OBSERVER_SERVICE_TOKEN"))
  and (.services.observer.environment | has("TELEGRAM_BOT_TOKEN"))
  and ((.services.observer.environment | has("LLM_API_KEY")) | not)
  and ((.services.observer.environment | has("OPENAI_API_KEY")) | not)
  and ((.services.observer.environment | has("S3_SECRET_ACCESS_KEY")) | not)
  and ((.services.observer.environment | has("DATABASE_URL")) | not)
  # Sprint 3.5: Remotion worker is fixed to the image build, one render at a
  # time; the 2560m limit reflects the recorded pre-measurement decision.
  and (.services.worker.environment.REMOTION_BUNDLE_DIR == "/app/remotion-bundle")
  and (.services.worker.environment.REMOTION_CHROMIUM_PATH == "/opt/chrome-headless-shell/chrome-headless-shell")
  and (.services.worker.environment.REMOTION_FONTS_DIR == "/usr/share/fonts/truetype")
  and (.services.worker.environment.REMOTION_CONCURRENCY == "1")
  and (.services.worker.environment.REMOTION_DISABLE_SANDBOX == "false")
  and (.services.worker.environment.RENDER_CONCURRENCY == "1")
  and ((.services.worker.mem_limit | tostring) | test("2684354560|2560m"))
' "$TMP/compose/config.json" >/dev/null
echo "check-monitoring: compose config ok"

echo "check-monitoring: Caddy public routes"
grep -q '@metrics path /metrics /metrics/\*' "$REPO_ROOT/infra/Caddyfile"
grep -q 'handle @metrics' "$REPO_ROOT/infra/Caddyfile"
grep -q '@api_metrics path /api/metrics /api/metrics/\*' "$REPO_ROOT/infra/Caddyfile"
grep -q 'handle @api_metrics' "$REPO_ROOT/infra/Caddyfile"
grep -q 'handle /api/v1/internal/\*' "$REPO_ROOT/infra/Caddyfile"
grep -q 'handle_path /monitoring/\*' "$REPO_ROOT/infra/Caddyfile"
grep -q 'reverse_proxy grafana:3000' "$REPO_ROOT/infra/Caddyfile"

echo "check-monitoring: OK"
