#!/usr/bin/env bash
# Post-deploy smoke for Sprint 1. Runs on the GitHub runner, not on the VPS.
# Requires: bash, curl, jq. Never prints tokens, passwords or response bodies.
#
# Env:
#   BASE_URL              https://<domain> (public origin, no /api suffix)
#   EXPECTED_SHA          full 40-char commit SHA expected in /api/health/ready
#   SMOKE_USER_EMAIL      optional: seeded author/owner for authenticated read smoke
#   SMOKE_USER_PASSWORD   optional: password for the above (never logged)
set -Eeuo pipefail

: "${BASE_URL:?BASE_URL is required (https://domain)}"
: "${EXPECTED_SHA:?EXPECTED_SHA is required}"
BASE_URL="${BASE_URL%/}"

if [[ ! "$BASE_URL" =~ ^https://[^/]+$ ]]; then
  echo "smoke: BASE_URL must be an https origin without a path, got a value that does not match" >&2
  exit 1
fi
if [[ ! "$EXPECTED_SHA" =~ ^[0-9a-f]{40}$ ]]; then
  echo "smoke: EXPECTED_SHA must be a full 40-char lowercase git SHA" >&2
  exit 1
fi

tmpdir="$(mktemp -d)"
cleanup() {
  rm -rf "$tmpdir"
}
trap cleanup EXIT
chmod 700 "$tmpdir"

# request <out-file> <url> [curl args...] -> prints HTTP status or nothing on transport error
request() {
  local out="$1" url="$2"
  shift 2
  curl -sS --proto '=https' --tlsv1.2 --max-time 25 \
    -o "$out" -w '%{http_code}' "$@" "$url" || true
}

fetch_until_200() {
  local out="$1" url="$2" label="$3"
  shift 3
  local code=""
  local attempt
  for attempt in 1 2 3 4 5 6 7 8 9 10 11 12; do
    code="$(request "$out" "$url" "$@")"
    if [[ "$code" == "200" ]]; then
      return 0
    fi
    sleep 5
  done
  echo "smoke: ${label} did not return 200 (last status: ${code:-transport-error})" >&2
  return 1
}

fetch_until_200 "$tmpdir/live" "$BASE_URL/api/health/live" "GET /api/health/live"
echo "smoke: live 200"

fetch_until_200 "$tmpdir/ready" "$BASE_URL/api/health/ready" "GET /api/health/ready"
echo "smoke: ready 200"

commit="$(jq -r '.commit // empty' "$tmpdir/ready" 2>/dev/null || true)"
if [[ "$commit" != "$EXPECTED_SHA" ]]; then
  echo "smoke: readiness commit mismatch (expected ${EXPECTED_SHA}, got '${commit:-missing}')" >&2
  exit 1
fi
echo "smoke: readiness commit matches ${EXPECTED_SHA}"

fetch_until_200 "$tmpdir/index.html" "$BASE_URL/" "GET / (web)"
if [[ ! -s "$tmpdir/index.html" ]]; then
  echo "smoke: web index is empty" >&2
  exit 1
fi
echo "smoke: web 200"

# Authentication must be required for product endpoints.
code="$(request "$tmpdir/unauth.json" "$BASE_URL/api/v1/me")"
if [[ "$code" != "401" ]]; then
  echo "smoke: GET /api/v1/me without token returned ${code:-transport-error}, expected 401" >&2
  exit 1
fi
echo "smoke: unauthenticated /api/v1/me rejected with 401"

# S3 security: Prometheus metrics and the internal observer audit endpoint must
# never be publicly proxied by Caddy. These are security checks, not monitoring
# health checks: they do not depend on Prometheus/Grafana/observer being up.
code="$(request "$tmpdir/api-metrics.txt" "$BASE_URL/api/metrics")"
if [[ "$code" != "404" ]]; then
  echo "smoke: GET /api/metrics returned ${code:-transport-error}, expected 404 (Caddy must block /api/metrics)" >&2
  exit 1
fi
echo "smoke: /api/metrics not exposed (404)"

code="$(request "$tmpdir/internal-observer.txt" "$BASE_URL/api/v1/internal/monitoring/observer/reports")"
if [[ "$code" != "404" ]]; then
  echo "smoke: GET /api/v1/internal/monitoring/observer/reports returned ${code:-transport-error}, expected 404 (Caddy must block internal endpoints)" >&2
  exit 1
fi
echo "smoke: internal monitoring audit endpoint not exposed (404)"

if [[ -n "${SMOKE_USER_EMAIL:-}" || -n "${SMOKE_USER_PASSWORD:-}" ]]; then
  if [[ -z "${SMOKE_USER_EMAIL:-}" || -z "${SMOKE_USER_PASSWORD:-}" ]]; then
    echo "smoke: set both SMOKE_USER_EMAIL and SMOKE_USER_PASSWORD or neither" >&2
    exit 1
  fi

  jq -n --arg email "$SMOKE_USER_EMAIL" --arg password "$SMOKE_USER_PASSWORD" \
    '{email: $email, password: $password}' > "$tmpdir/login-request.json"
  chmod 600 "$tmpdir/login-request.json"

  code="$(request "$tmpdir/login-response.json" "$BASE_URL/api/v1/auth/login" \
    -H 'Content-Type: application/json' --data-binary @"$tmpdir/login-request.json")"
  if [[ "$code" != "200" ]]; then
    echo "smoke: POST /api/v1/auth/login returned ${code:-transport-error}, expected 200" >&2
    exit 1
  fi

  token="$(jq -r '.access_token // empty' "$tmpdir/login-response.json" 2>/dev/null || true)"
  if [[ -z "$token" ]]; then
    echo "smoke: login response did not contain access_token" >&2
    exit 1
  fi

  auth_code="$(request "$tmpdir/me.json" "$BASE_URL/api/v1/me" -H "Authorization: Bearer ${token}")"
  if [[ "$auth_code" != "200" ]]; then
    echo "smoke: authenticated GET /api/v1/me returned ${auth_code:-transport-error}, expected 200" >&2
    exit 1
  fi

  templates_code="$(request "$tmpdir/templates.json" "$BASE_URL/api/v1/templates" -H "Authorization: Bearer ${token}")"
  if [[ "$templates_code" != "200" ]]; then
    echo "smoke: authenticated GET /api/v1/templates returned ${templates_code:-transport-error}, expected 200" >&2
    exit 1
  fi
  unset token
  echo "smoke: authenticated login, /api/v1/me and /api/v1/templates 200"
else
  echo "smoke: authenticated smoke skipped (SMOKE_USER_EMAIL/SMOKE_USER_PASSWORD not configured)"
fi

echo "smoke: OK"
