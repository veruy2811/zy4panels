#!/usr/bin/env bash
set -euo pipefail

# =============================================================================
# ZY4 Nexus — Automated Installer for Ubuntu Server 22.04 / 24.04
# =============================================================================

INSTALL_DIR="/opt/zy4-nexus"
DATA_DIR="/var/lib/zy4-nexus"

if [[ $EUID -ne 0 ]]; then
  echo "ERROR: Please run this installer as root (sudo bash install.sh)." >&2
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
fi

echo "[3/6] Creating least-privilege directories..."
mkdir -p "$DATA_DIR/volumes" "$DATA_DIR/backups" "$INSTALL_DIR"
chmod 750 "$DATA_DIR" "$DATA_DIR/volumes" "$DATA_DIR/backups"

if [[ ! -f "$INSTALL_DIR/.env" ]]; then
  echo "[4/6] Generating secure .env from .env.example..."
  cp .env.example "$INSTALL_DIR/.env"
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
  echo "  -> Review $INSTALL_DIR/.env to set APP_URL, INITIAL_ADMIN_EMAIL, and INITIAL_ADMIN_PASSWORD."
fi

echo "[5/6] Syncing project source into $INSTALL_DIR..."
cp -rn . "$INSTALL_DIR/" 2>/dev/null || true

echo "[6/6] Ready to start ZY4 Nexus!"
echo "Next steps:"
echo "  1. Edit $INSTALL_DIR/.env (set domain, admin email, and admin password)"
echo "  2. cd $INSTALL_DIR && docker compose up -d --build"
echo "  3. docker compose exec api node packages/database/src/seed.js"
echo "  4. Obtain TLS certs via certbot and update infrastructure/nginx/zy4-nexus.conf"
