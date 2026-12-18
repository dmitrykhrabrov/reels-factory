#!/usr/bin/env bash
# Root-only bootstrap for a clean Ubuntu 22.04/24.04 or Debian 12 VPS.
#
# What it does (idempotent):
#   - installs Docker Engine + Compose plugin, UFW, fail2ban, SSH hardening;
#   - creates the deploy user (no docker group, only narrow sudo for reels-deploy);
#   - installs /opt/reels-factory (compose, env example, init SQL, runbook),
#     helper scripts and systemd units;
#   - with a prepared root-only env file: logs in to GHCR, pulls images, runs
#     migrations + idempotent seed, starts the stack, enables boot/backup/watchdog.
#
# Required before the app phase:
#   root-only env file (see infra/.env.example) with DOMAIN, GHCR image names,
#   IMAGE_TAG (unless --image-tag is given) and application secrets.
#
# Usage (from a repo checkout):
#   sudo bash infra/scripts/bootstrap-vps.sh \
#     --env-file /root/reels.env \
#     --image-tag <40-char-main-sha> \
#     --deploy-pubkey-file /root/reels-deploy.pub \
#     [--ghcr-user <github-user> --ghcr-token-file /root/ghcr-read-token] \
#     [--ssh-root-login no|prohibit-password] [--host-only]
#
# Never printed: env values, tokens, passwords. All persisted secrets are
# root-only under /opt/reels-factory/.env.
set -Eeuo pipefail

APP_ROOT="/opt/reels-factory"
SCRIPT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
SOURCE_INFRA="${INFRA_SOURCE:-$(cd -- "$SCRIPT_DIR/.." && pwd)}"

DEPLOY_USER="deploy"
SSH_PORT="22"
ROOT_LOGIN=""
ROOT_LOGIN_EXPLICIT=0
HOST_ONLY=0
ENV_FILE_SRC=""
DEPLOY_PUBKEY_FILE=""
IMAGE_TAG_ARG=""
GHCR_USER=""
GHCR_TOKEN_FILE=""

die() {
  printf 'bootstrap: ERROR: %s\n' "$*" >&2
  exit 1
}

say() {
  printf 'bootstrap: %s\n' "$*"
}

usage() {
  cat <<'EOF'
Usage: sudo bash infra/scripts/bootstrap-vps.sh [options]

Options:
  --env-file <path>              install prepared env file as /opt/reels-factory/.env (root 600)
  --image-tag <40-char-sha>      exact GHCR image tag to deploy
  --deploy-pubkey-file <path>    public key(s) for the deploy user
  --deploy-user <name>           deploy account name (default: deploy)
  --ssh-port <port>              SSH port to allow in UFW/fail2ban (default: 22)
  --ssh-root-login <mode>        "no" or "prohibit-password"; default: "no" when a
                                 deploy key is installed, otherwise "prohibit-password"
  --ghcr-user <github-user>      GitHub user for `docker login ghcr.io`
  --ghcr-token-file <path>       root-owned file with a read:packages token; piped
                                 to `docker login`, never printed
  --source-dir <path>            infra/ directory to install (default: this checkout)
  --host-only                    prepare host and files only; do not deploy/enable app
  -h, --help                     show this help
EOF
}

while [[ $# -gt 0 ]]; do
  case "$1" in
    --env-file)
      ENV_FILE_SRC="${2:-}"
      [[ -n "$ENV_FILE_SRC" ]] || die "--env-file needs a path"
      shift 2
      ;;
    --image-tag)
      IMAGE_TAG_ARG="${2:-}"
      [[ -n "$IMAGE_TAG_ARG" ]] || die "--image-tag needs a value"
      shift 2
      ;;
    --deploy-pubkey-file)
      DEPLOY_PUBKEY_FILE="${2:-}"
      [[ -n "$DEPLOY_PUBKEY_FILE" ]] || die "--deploy-pubkey-file needs a path"
      shift 2
      ;;
    --deploy-user)
      DEPLOY_USER="${2:-}"
      [[ -n "$DEPLOY_USER" ]] || die "--deploy-user needs a value"
      shift 2
      ;;
    --ssh-port)
      SSH_PORT="${2:-}"
      [[ "$SSH_PORT" =~ ^[0-9]+$ ]] || die "--ssh-port must be numeric"
      shift 2
      ;;
    --ssh-root-login)
      ROOT_LOGIN="${2:-}"
      ROOT_LOGIN_EXPLICIT=1
      [[ "$ROOT_LOGIN" == "no" || "$ROOT_LOGIN" == "prohibit-password" ]] \
        || die "--ssh-root-login must be no or prohibit-password"
      shift 2
      ;;
    --ghcr-user)
      GHCR_USER="${2:-}"
      shift 2
      ;;
    --ghcr-token-file)
      GHCR_TOKEN_FILE="${2:-}"
      shift 2
      ;;
    --source-dir)
      SOURCE_INFRA="${2:-}"
      [[ -n "$SOURCE_INFRA" ]] || die "--source-dir needs a path"
      shift 2
      ;;
    --host-only)
      HOST_ONLY=1
      shift
      ;;
    -h|--help)
      usage
      exit 0
      ;;
    *)
      usage >&2
      die "unknown option: $1"
      ;;
  esac
done

[[ "${EUID:-$(id -u)}" -eq 0 ]] || die "must run as root"
[[ "$DEPLOY_USER" != "root" ]] || die "deploy user must not be root"
[[ -f "$SOURCE_INFRA/docker-compose.yml" ]] || die "infra source not found: $SOURCE_INFRA/docker-compose.yml"
[[ -f "$SOURCE_INFRA/Dockerfile.api" ]] || die "infra source not found: $SOURCE_INFRA/Dockerfile.api"
[[ -f "$SOURCE_INFRA/Dockerfile.web" ]] || die "infra source not found: $SOURCE_INFRA/Dockerfile.web"
[[ -f "$SOURCE_INFRA/scripts/deploy-vps.sh" ]] || die "deploy script missing from infra source"
[[ -f "$SOURCE_INFRA/scripts/backup-db.sh" ]] || die "backup script missing from infra source"
[[ -f "$SOURCE_INFRA/scripts/watchdog.sh" ]] || die "watchdog script missing from infra source"
[[ -f "$SOURCE_INFRA/monitoring/prometheus/prometheus.yml" ]] || die "Prometheus config missing from infra source"
[[ -f "$SOURCE_INFRA/monitoring/prometheus/entrypoint.sh" ]] || die "Prometheus entrypoint missing from infra source"
[[ -f "$SOURCE_INFRA/monitoring/grafana/provisioning/datasources/prometheus.yml" ]] || die "Grafana datasource provisioning missing from infra source"
[[ -f "$SOURCE_INFRA/monitoring/grafana/provisioning/dashboards/dashboards.yml" ]] || die "Grafana dashboard provisioning missing from infra source"

# shellcheck disable=SC1091
. /etc/os-release
case "${ID:-}" in
  ubuntu|debian) ;;
  *) die "unsupported OS '${ID:-unknown}'; expected Ubuntu or Debian" ;;
esac
[[ -n "${VERSION_CODENAME:-}" ]] || die "VERSION_CODENAME is not set by /etc/os-release"

# ---------------------------------------------------------------------------
# Host packages
# ---------------------------------------------------------------------------
say "installing base packages"
export DEBIAN_FRONTEND=noninteractive
apt-get update -y
apt-get install -y --no-install-recommends \
  ca-certificates curl gnupg sudo util-linux ufw fail2ban openssh-server jq

DOCKER_CONFIG_CREATED=0
if ! command -v docker >/dev/null 2>&1; then
  say "installing Docker Engine and Compose plugin"
  install -m 0755 -d /etc/apt/keyrings
  curl -fsSL "https://download.docker.com/linux/${ID}/gpg" -o /etc/apt/keyrings/docker.asc
  chmod a+r /etc/apt/keyrings/docker.asc
  printf 'deb [arch=%s signed-by=/etc/apt/keyrings/docker.asc] https://download.docker.com/linux/%s %s stable\n' \
    "$(dpkg --print-architecture)" "$ID" "$VERSION_CODENAME" \
    > /etc/apt/sources.list.d/docker.list
  apt-get update -y
  apt-get install -y --no-install-recommends \
    docker-ce docker-ce-cli containerd.io docker-buildx-plugin docker-compose-plugin
fi
if ! docker compose version >/dev/null 2>&1; then
  say "installing Docker Compose plugin"
  apt-get update -y
  apt-get install -y --no-install-recommends docker-compose-plugin
fi

if [[ ! -f /etc/docker/daemon.json ]]; then
  mkdir -p /etc/docker
  cat > /etc/docker/daemon.json <<'EOF'
{
  "log-driver": "json-file",
  "log-opts": {
    "max-size": "10m",
    "max-file": "5"
  }
}
EOF
  DOCKER_CONFIG_CREATED=1
fi

systemctl enable docker
if [[ "$DOCKER_CONFIG_CREATED" == "1" ]]; then
  systemctl restart docker || systemctl start docker
else
  systemctl start docker
fi

# ---------------------------------------------------------------------------
# Deploy user
# ---------------------------------------------------------------------------
if ! id -u "$DEPLOY_USER" >/dev/null 2>&1; then
  say "creating deploy user ${DEPLOY_USER}"
  useradd --create-home --shell /bin/bash "$DEPLOY_USER"
fi
DEPLOY_HOME="$(getent passwd "$DEPLOY_USER" | cut -d: -f6)"
DEPLOY_GROUP="$(id -gn "$DEPLOY_USER")"
[[ -n "$DEPLOY_HOME" ]] || die "cannot determine home directory of ${DEPLOY_USER}"
[[ -n "$DEPLOY_GROUP" ]] || die "cannot determine primary group of ${DEPLOY_USER}"

if [[ -n "$DEPLOY_PUBKEY_FILE" ]]; then
  [[ -f "$DEPLOY_PUBKEY_FILE" ]] || die "public key file not found: $DEPLOY_PUBKEY_FILE"
  install -d -m 700 -o "$DEPLOY_USER" -g "$DEPLOY_GROUP" "$DEPLOY_HOME/.ssh"
  install -m 600 -o "$DEPLOY_USER" -g "$DEPLOY_GROUP" \
    "$DEPLOY_PUBKEY_FILE" "$DEPLOY_HOME/.ssh/authorized_keys"
  chown -R "$DEPLOY_USER:$DEPLOY_GROUP" "$DEPLOY_HOME/.ssh"
fi

# ---------------------------------------------------------------------------
# SSH hardening
# ---------------------------------------------------------------------------
if [[ "$ROOT_LOGIN_EXPLICIT" == "0" ]]; then
  if [[ -s "$DEPLOY_HOME/.ssh/authorized_keys" ]]; then
    ROOT_LOGIN="no"
  else
    ROOT_LOGIN="prohibit-password"
  fi
fi

say "hardening SSH (root login: ${ROOT_LOGIN}, password auth: off)"
install -d -m 755 /etc/ssh/sshd_config.d
# 00-* sorts before distro/cloud-init drop-ins (OpenSSH uses the first value).
cat > /etc/ssh/sshd_config.d/00-reels-factory.conf <<EOF
# Managed by infra/scripts/bootstrap-vps.sh
PasswordAuthentication no
KbdInteractiveAuthentication no
PermitEmptyPasswords no
PubkeyAuthentication yes
PermitRootLogin ${ROOT_LOGIN}
X11Forwarding no
AllowAgentForwarding no
AllowTcpForwarding no
GatewayPorts no
MaxAuthTries 4
EOF
if ! sshd -t; then
  rm -f /etc/ssh/sshd_config.d/00-reels-factory.conf
  die "sshd configuration test failed; hardening file removed"
fi
if ! sshd -T 2>/dev/null | grep -qi '^passwordauthentication no$'; then
  die "effective sshd config still allows password authentication; fix /etc/ssh/sshd_config.d ordering"
fi
systemctl reload ssh 2>/dev/null || systemctl reload sshd 2>/dev/null || systemctl restart ssh 2>/dev/null || true

# ---------------------------------------------------------------------------
# Firewall / fail2ban
# ---------------------------------------------------------------------------
say "configuring UFW (SSH ${SSH_PORT}/tcp, 80/tcp, 443/tcp)"
ufw allow "${SSH_PORT}/tcp" >/dev/null
ufw allow 80/tcp >/dev/null
ufw allow 443/tcp >/dev/null
ufw default deny incoming >/dev/null
ufw default allow outgoing >/dev/null
ufw --force enable >/dev/null

install -d -m 755 /etc/fail2ban/jail.d
cat > /etc/fail2ban/jail.d/reels-sshd.local <<EOF
[sshd]
enabled = true
port = ${SSH_PORT}
EOF
systemctl enable fail2ban >/dev/null 2>&1 || true
systemctl restart fail2ban || say "WARNING: fail2ban did not restart"

# ---------------------------------------------------------------------------
# App files, helpers, sudoers, systemd
# ---------------------------------------------------------------------------
say "installing app files under ${APP_ROOT}"
install -d -m 755 "$APP_ROOT" "$APP_ROOT/postgres" "$APP_ROOT/postgres/init"
install -d -m 700 "$APP_ROOT/state" "$APP_ROOT/backups"

install -m 644 -o root -g root "$SOURCE_INFRA/docker-compose.yml" "$APP_ROOT/docker-compose.yml"
install -m 644 -o root -g root "$SOURCE_INFRA/.env.example" "$APP_ROOT/.env.example"
install -m 644 -o root -g root "$SOURCE_INFRA/postgres/init/00-extensions.sql" \
  "$APP_ROOT/postgres/init/00-extensions.sql"
install -m 644 -o root -g root "$SOURCE_INFRA/RUNBOOK.md" "$APP_ROOT/README-RUNBOOK.md"
# Sprint 3 monitoring provisioning (Prometheus config/entrypoint, Grafana
# datasource/dashboard). Installed read-only into the Compose project; no
# manual Grafana/Prometheus configuration is required.
install -d -m 755 "$APP_ROOT/monitoring"
cp -R "$SOURCE_INFRA/monitoring/." "$APP_ROOT/monitoring/"
chown -R root:root "$APP_ROOT/monitoring"
chmod -R u=rwX,go=rX "$APP_ROOT/monitoring"
# Secret-scan tooling for the manual CI/VPS log check (see RUNBOOK.md §15).
install -m 644 -o root -g root "$SOURCE_INFRA/gitleaks.toml" "$APP_ROOT/gitleaks.toml"
install -m 755 -o root -g root "$SOURCE_INFRA/scripts/install-gitleaks.sh" \
  /usr/local/sbin/reels-install-gitleaks

install -m 755 -o root -g root "$SOURCE_INFRA/scripts/deploy-vps.sh" /usr/local/sbin/reels-deploy
install -m 755 -o root -g root "$SOURCE_INFRA/scripts/backup-db.sh" /usr/local/sbin/reels-backup
install -m 755 -o root -g root "$SOURCE_INFRA/scripts/watchdog.sh" /usr/local/sbin/reels-healthcheck

cat > /etc/sudoers.d/reels-deploy <<EOF
# Narrow root bridge for CI deploys. No shell, no docker group membership.
${DEPLOY_USER} ALL=(root) NOPASSWD: /usr/local/sbin/reels-deploy deploy *, /usr/local/sbin/reels-deploy rollback, /usr/local/sbin/reels-deploy rollback *, /usr/local/sbin/reels-deploy current
EOF
chmod 440 /etc/sudoers.d/reels-deploy
visudo -cf /etc/sudoers.d/reels-deploy >/dev/null || die "sudoers syntax check failed"

for unit in reels-factory.service reels-backup.service reels-backup.timer \
  reels-watchdog.service reels-watchdog.timer; do
  install -m 644 -o root -g root "$SOURCE_INFRA/systemd/$unit" "/etc/systemd/system/$unit"
done
systemctl daemon-reload

if [[ -n "$ENV_FILE_SRC" ]]; then
  [[ -f "$ENV_FILE_SRC" ]] || die "env file not found: $ENV_FILE_SRC"
  install -m 600 -o root -g root "$ENV_FILE_SRC" "$APP_ROOT/.env"
fi

if [[ ! -f "$APP_ROOT/.env" ]]; then
  say "host is ready, but ${APP_ROOT}/.env is not present."
  say "prepare it from ${APP_ROOT}/.env.example (root 600), then re-run this script."
  if [[ "$HOST_ONLY" == "1" ]]; then
    exit 0
  fi
  exit 2
fi
chown root:root "$APP_ROOT/.env"
chmod 600 "$APP_ROOT/.env"

if [[ "$HOST_ONLY" == "1" ]]; then
  say "host-only bootstrap complete; app was not started and units were not enabled"
  exit 0
fi

# ---------------------------------------------------------------------------
# Validate env and deploy
# ---------------------------------------------------------------------------
env_value() {
  local key="$1"
  awk -F= -v k="$key" '$1 == k { sub(/^[^=]*=/, ""); print; exit }' "$APP_ROOT/.env" \
    | sed -e 's/^"//' -e 's/"$//' -e "s/^'//" -e "s/'$//"
}

DOMAIN_VALUE="$(env_value DOMAIN)"
API_IMAGE_VALUE="$(env_value API_IMAGE)"
WEB_IMAGE_VALUE="$(env_value WEB_IMAGE)"
ENV_IMAGE_TAG="$(env_value IMAGE_TAG)"
TAG="${IMAGE_TAG_ARG:-$ENV_IMAGE_TAG}"

[[ -n "$DOMAIN_VALUE" ]] || die "DOMAIN is empty in ${APP_ROOT}/.env"
[[ "$DOMAIN_VALUE" =~ ^[A-Za-z0-9.-]+$ ]] || die "DOMAIN must be a bare hostname (no scheme or path)"
[[ -n "$API_IMAGE_VALUE" ]] || die "API_IMAGE is empty in ${APP_ROOT}/.env"
[[ -n "$WEB_IMAGE_VALUE" ]] || die "WEB_IMAGE is empty in ${APP_ROOT}/.env"
[[ "$TAG" =~ ^[0-9a-f]{40}$ ]] || die "image tag must be a full 40-char lowercase git SHA (use --image-tag)"

# Validate required app secrets without printing values. The app performs its
# own schema validation too; this catches obvious omissions before pulling.
for required_key in DATABASE_URL JWT_SECRET SEED_OWNER_EMAIL SEED_OWNER_PASSWORD \
  SEED_AUTHOR_EMAIL SEED_AUTHOR_PASSWORD LLM_PROVIDER LLM_API_KEY; do
  if [[ -z "$(env_value "$required_key")" ]]; then
    die "${required_key} is empty in ${APP_ROOT}/.env"
  fi
done
JWT_SECRET_VALUE="$(env_value JWT_SECRET)"
[[ "${#JWT_SECRET_VALUE}" -ge 32 ]] || die "JWT_SECRET must be at least 32 characters"

# Sprint 3 (Day 33) + S2-amendment 2026-12-18: production embeddings are the
# local ONNX intfloat/multilingual-e5-base (768). OPENAI_API_KEY is no longer
# required or used for embeddings; the model is checked inside the image by the
# deploy agent (file/manifest checksum) and by API readiness (load/768/revision).
LLM_PROVIDER_VALUE="$(env_value LLM_PROVIDER)"
[[ "$LLM_PROVIDER_VALUE" == "deepseek" ]] || die "LLM_PROVIDER must be deepseek in production"
for required_key in EMBEDDING_PROVIDER EMBEDDING_MODEL EMBEDDING_MODEL_REVISION \
  EMBEDDING_MODEL_PATH EMBEDDING_MODEL_FILE EMBEDDING_MODEL_SHA256 EMBEDDING_DIMENSIONS EMBEDDING_MAX_TOKENS \
  S3_ENDPOINT S3_ACCESS_KEY_ID S3_SECRET_ACCESS_KEY; do
  if [[ -z "$(env_value "$required_key")" ]]; then
    die "${required_key} is empty in ${APP_ROOT}/.env"
  fi
done
[[ "$(env_value EMBEDDING_PROVIDER)" == "local" ]] \
  || die "EMBEDDING_PROVIDER must be local in production (ONNX e5-base/768; openai/fake are not allowed)"
[[ "$(env_value EMBEDDING_MODEL)" == "intfloat/multilingual-e5-base" ]] \
  || die "EMBEDDING_MODEL must be intfloat/multilingual-e5-base"
[[ "$(env_value EMBEDDING_DIMENSIONS)" == "768" ]] \
  || die "EMBEDDING_DIMENSIONS must be 768"
[[ "$(env_value EMBEDDING_MAX_TOKENS)" == "512" ]] \
  || die "EMBEDDING_MAX_TOKENS must be 512"
# Pinned production artifact (selected quantized after VPS benchmark
# 2026-12-18). Keep these in sync with infra/model/e5-base.lock and
# infra/.env.example; changing the model requires a new decision/reindex.
E5_EXPECTED_REVISION="1ec9243030a27d1a115d5c340572074c125b58b2"
E5_EXPECTED_SHA256="df7a9a29309e3ad491e1783adf8baee710262cc06079c7cbab63c630277fac94"
E5_EXPECTED_PATH="/app/models/multilingual-e5-base"
E5_EXPECTED_MODEL_FILE="onnx/model_quantized.onnx"
EMBEDDING_REVISION_VALUE="$(env_value EMBEDDING_MODEL_REVISION)"
[[ "$EMBEDDING_REVISION_VALUE" == "$E5_EXPECTED_REVISION" ]] \
  || die "EMBEDDING_MODEL_REVISION must be the pinned Xenova revision ${E5_EXPECTED_REVISION}"
EMBEDDING_SHA_VALUE="$(env_value EMBEDDING_MODEL_SHA256)"
[[ "$EMBEDDING_SHA_VALUE" == "$E5_EXPECTED_SHA256" ]] \
  || die "EMBEDDING_MODEL_SHA256 must be the pinned quantized-file SHA-256 ${E5_EXPECTED_SHA256}"
EMBEDDING_PATH_VALUE="$(env_value EMBEDDING_MODEL_PATH)"
[[ "$EMBEDDING_PATH_VALUE" == "$E5_EXPECTED_PATH" ]] \
  || die "EMBEDDING_MODEL_PATH must be ${E5_EXPECTED_PATH}"
EMBEDDING_FILE_VALUE="$(env_value EMBEDDING_MODEL_FILE)"
[[ "$EMBEDDING_FILE_VALUE" == "$E5_EXPECTED_MODEL_FILE" ]] \
  || die "EMBEDDING_MODEL_FILE must be the pinned quantized file ${E5_EXPECTED_MODEL_FILE}"
S3_ENDPOINT_VALUE="$(env_value S3_ENDPOINT)"
[[ "$S3_ENDPOINT_VALUE" == "http://minio:9000" ]] \
  || die "S3_ENDPOINT must be http://minio:9000 (internal Compose network, never public)"
S3_BUCKET_VALUE="$(env_value S3_BUCKET)"
S3_BUCKET_VALUE="${S3_BUCKET_VALUE:-reels-rag}"
[[ "$S3_BUCKET_VALUE" =~ ^[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]$ ]] \
  || die "S3_BUCKET must be a valid private bucket name (3-63 chars, lowercase)"
S3_FORCE_PATH_STYLE_VALUE="$(env_value S3_FORCE_PATH_STYLE)"
if [[ -n "$S3_FORCE_PATH_STYLE_VALUE" && "$S3_FORCE_PATH_STYLE_VALUE" != "true" ]]; then
  die "S3_FORCE_PATH_STYLE must be true for MinIO"
fi
S3_ACCESS_KEY_ID_VALUE="$(env_value S3_ACCESS_KEY_ID)"
[[ "${#S3_ACCESS_KEY_ID_VALUE}" -ge 3 ]] || die "S3_ACCESS_KEY_ID is too short (min 3)"
S3_SECRET_ACCESS_KEY_VALUE="$(env_value S3_SECRET_ACCESS_KEY)"
[[ "${#S3_SECRET_ACCESS_KEY_VALUE}" -ge 8 ]] || die "S3_SECRET_ACCESS_KEY is too short (min 8)"

# Sprint 3 monitoring/observer/Telegram variables. Values are never printed.
# Grafana, Prometheus and observer health are NOT a deploy gate; these checks
# only catch missing configuration before pulling images. The deploy agent
# still gates only on API /health/ready and the embedding artifact.
for required_key in GRAFANA_ADMIN_USER GRAFANA_ADMIN_PASSWORD GRAFANA_ROOT_URL \
  MONITORING_AGENT_TOKEN OBSERVER_SERVICE_TOKEN OBSERVER_DATABASE_URL \
  TELEGRAM_BOT_TOKEN TELEGRAM_CHAT_ID; do
  if [[ -z "$(env_value "$required_key")" ]]; then
    die "${required_key} is empty in ${APP_ROOT}/.env"
  fi
done
GRAFANA_ROOT_URL_VALUE="$(env_value GRAFANA_ROOT_URL)"
[[ "$GRAFANA_ROOT_URL_VALUE" == "https://${DOMAIN_VALUE}/monitoring/" ]] \
  || die "GRAFANA_ROOT_URL must be https://${DOMAIN_VALUE}/monitoring/"
GRAFANA_ADMIN_PASSWORD_VALUE="$(env_value GRAFANA_ADMIN_PASSWORD)"
[[ "${#GRAFANA_ADMIN_PASSWORD_VALUE}" -ge 8 ]] || die "GRAFANA_ADMIN_PASSWORD is too short (min 8)"
MONITORING_AGENT_TOKEN_VALUE="$(env_value MONITORING_AGENT_TOKEN)"
OBSERVER_SERVICE_TOKEN_VALUE="$(env_value OBSERVER_SERVICE_TOKEN)"
[[ "${#MONITORING_AGENT_TOKEN_VALUE}" -ge 16 ]] || die "MONITORING_AGENT_TOKEN is too short (min 16)"
[[ "${#OBSERVER_SERVICE_TOKEN_VALUE}" -ge 16 ]] || die "OBSERVER_SERVICE_TOKEN is too short (min 16)"
[[ "$MONITORING_AGENT_TOKEN_VALUE" != "$OBSERVER_SERVICE_TOKEN_VALUE" ]] \
  || die "MONITORING_AGENT_TOKEN and OBSERVER_SERVICE_TOKEN must be different"
OBSERVER_DATABASE_URL_VALUE="$(env_value OBSERVER_DATABASE_URL)"
[[ "$OBSERVER_DATABASE_URL_VALUE" == postgresql://* ]] \
  || die "OBSERVER_DATABASE_URL must be a postgresql:// URL for the observer pg-boss queue role"
[[ "$OBSERVER_DATABASE_URL_VALUE" != "$(env_value DATABASE_URL)" ]] \
  || die "OBSERVER_DATABASE_URL must use a separate observer DB role/connection"
[[ -z "$(env_value MONITORING_REPORT_CHANNEL)" || "$(env_value MONITORING_REPORT_CHANNEL)" == "telegram" ]] \
  || die "MONITORING_REPORT_CHANNEL must be telegram (Q-S3-2)"
[[ "$(env_value PROMETHEUS_RETENTION)" == "" || "$(env_value PROMETHEUS_RETENTION)" =~ ^[0-9]+[smhdwy]$ ]] \
  || die "PROMETHEUS_RETENTION must look like 30d"
[[ "$(env_value PROMETHEUS_SCRAPE_INTERVAL)" == "" || "$(env_value PROMETHEUS_SCRAPE_INTERVAL)" =~ ^[0-9]+[smhdw]$ ]] \
  || die "PROMETHEUS_SCRAPE_INTERVAL must look like 15s"
PROMETHEUS_URL_VALUE="$(env_value PROMETHEUS_URL)"
[[ -z "$PROMETHEUS_URL_VALUE" || "$PROMETHEUS_URL_VALUE" == "http://prometheus:9090" ]] \
  || die "PROMETHEUS_URL must be http://prometheus:9090 (internal Compose Prometheus)"

if [[ -n "$GHCR_TOKEN_FILE" ]]; then
  [[ -n "$GHCR_USER" ]] || die "--ghcr-token-file requires --ghcr-user"
  [[ -f "$GHCR_TOKEN_FILE" ]] || die "GHCR token file not found"
  say "logging in to ghcr.io as ${GHCR_USER} (token not printed)"
  docker login ghcr.io -u "$GHCR_USER" --password-stdin < "$GHCR_TOKEN_FILE" >/dev/null
fi

say "deploying image tag ${TAG}"
/usr/local/sbin/reels-deploy deploy "$TAG"

say "enabling systemd boot unit and timers"
systemctl enable reels-factory.service reels-backup.timer reels-watchdog.timer >/dev/null
systemctl start reels-factory.service
systemctl enable --now reels-backup.timer reels-watchdog.timer >/dev/null

say "bootstrap complete"
say "health: curl -fsS https://${DOMAIN_VALUE}/api/health/ready"
say "current tag: sudo /usr/local/sbin/reels-deploy current"
