#!/usr/bin/env bash
# Install a pinned gitleaks binary (Linux x64) with checksum verification.
# Usage: install-gitleaks.sh [install-dir]   (default: /usr/local/bin)
# CI passes a workspace temp dir to avoid sudo; the script prints no secrets.
set -Eeuo pipefail

GITLEAKS_VERSION="8.30.1"
GITLEAKS_ASSET="gitleaks_${GITLEAKS_VERSION}_linux_x64.tar.gz"
GITLEAKS_URL="https://github.com/gitleaks/gitleaks/releases/download/v${GITLEAKS_VERSION}/${GITLEAKS_ASSET}"
GITLEAKS_SHA256="551f6fc83ea457d62a0d98237cbad105af8d557003051f41f3e7ca7b3f2470eb"

# Guard against a typo in the pinned digest: sha256sum expects 64 hex chars.
if [[ ! "$GITLEAKS_SHA256" =~ ^[0-9a-f]{64}$ ]]; then
  echo "install-gitleaks: GITLEAKS_SHA256 must be exactly 64 lowercase hex characters" >&2
  exit 1
fi

DEST_DIR="${1:-/usr/local/bin}"
TMP_DIR="$(mktemp -d)"
cleanup() {
  rm -rf "$TMP_DIR"
}
trap cleanup EXIT

mkdir -p "$DEST_DIR"
curl -fsSL "$GITLEAKS_URL" -o "$TMP_DIR/$GITLEAKS_ASSET"
printf '%s  %s\n' "$GITLEAKS_SHA256" "$TMP_DIR/$GITLEAKS_ASSET" \
  | sha256sum -c - >/dev/null
tar -xzf "$TMP_DIR/$GITLEAKS_ASSET" -C "$TMP_DIR" gitleaks
install -m 0755 "$TMP_DIR/gitleaks" "$DEST_DIR/gitleaks"

"$DEST_DIR/gitleaks" version
