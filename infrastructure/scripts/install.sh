#!/usr/bin/env bash
set -euo pipefail

# =============================================================================
# ZY4 Nexus — Automated Installer for Ubuntu Server 22.04 / 24.04
# Safe to invoke from any working directory.
# =============================================================================

INSTALL_DIR="/opt/zy4-nexus"
DATA_DIR="/var/lib/zy4-nexus"
SCRIPT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd -- "${SCRIPT_DIR}/../.." && pwd)"

if [[ $EUID -ne 0 ]]; then
  echo "ERROR: Please run this installer as root (sudo bash install.sh)." >&2
  exit 1
fi

if [[ ! -f "$REPO_ROOT/docker-compose.yml" || ! -f "$REPO_ROOT/.env.example" ]]; then
  echo "ERROR: Could not locate the project root or .env.example beside this installer." >&2
  exit 1
fi

echo "[1/6] Installing system prerequisites..."
apt-get update -y
apt-get install -y ca-certificates curl gnupg openssl jq ufw

if ! command -v docker >/dev/null 2>&1; then
  echo "[2/6] Installing Docker Engine..."
  curl -fsSL https://get.docker.com | sh
  systemctl enable --now docker
else
  echo "[2/6] Docker already installed."
  systemctl enable --now docker
fi

echo "[3/6] Creating data directories..."
mkdir -p "$DATA_DIR/volumes" "$DATA_DIR/backups" "$INSTALL_DIR"
chmod 750 "$DATA_DIR" "$DATA_DIR/volumes" "$DATA_DIR/backups"

echo "[4/6] Installing project source..."
if [[ "$REPO_ROOT" != "$INSTALL_DIR" ]]; then
  cp -a "$REPO_ROOT/." "$INSTALL_DIR/"
fi

if [[ ! -f "$INSTALL_DIR/.env" ]]; then
  echo "[5/6] Generating private environment file..."
  cp "$INSTALL_DIR/.env.example" "$INSTALL_DIR/.env"
  sed -i "s/CHANGE_ME_STRONG_RANDOM_PASSWORD/$(openssl rand -hex 24)/g" "$INSTALL_DIR/.env"
  sed -i "s/CHANGE_ME_STRONG_REDIS_PASSWORD/$(openssl rand -hex 24)/g" "$INSTALL_DIR/.env"
  sed -i "s/CHANGE_ME_64_HEX_CHARS_ACCESS_SECRET/$(openssl rand -hex 32)/g" "$INSTALL_DIR/.env"
  sed -i "s/CHANGE_ME_64_HEX_CHARS_REFRESH_SECRET/$(openssl rand -hex 32)/g" "$INSTALL_DIR/.env"
  sed -i "s/CHANGE_ME_64_HEX_CHARS_SESSION_SECRET/$(openssl rand -hex 32)/g" "$INSTALL_DIR/.env"
  sed -i "s/CHANGE_ME_64_HEX_CHARS_CSRF_SECRET/$(openssl rand -hex 32)/g" "$INSTALL_DIR/.env"
  sed -i "s/CHANGE_ME_64_HEX_CHARS_AES256_KEY/$(openssl rand -hex 32)/g" "$INSTALL_DIR/.env"
  sed -i "s/CHANGE_ME_NODE_AGENT_TOKEN/$(openssl rand -hex 32)/g" "$INSTALL_DIR/.env"
  sed -i "s/CHANGE_ME_NODE_HMAC_SECRET/$(openssl rand -hex 32)/g" "$INSTALL_DIR/.env"
  chmod 600 "$INSTALL_DIR/.env"
else
  echo "[5/6] Existing .env found; leaving it untouched."
fi

echo "[6/6] Source installed."
echo "IMPORTANT: The current API still uses an in-memory application store."
echo "Do not expose this deployment to customers or use it for production data."
echo "PostgreSQL connectivity is not yet equivalent to PostgreSQL-backed API persistence."
echo "See docs/KNOWN_LIMITATIONS.md before starting the stack."
