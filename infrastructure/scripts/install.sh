#!/usr/bin/env bash
set -Eeuo pipefail

# ZY4 Nexus Ubuntu 24.04 evaluation installer.
INSTALL_DIR="/opt/zy4-nexus"
DATA_DIR="/var/lib/zy4-nexus"
SCRIPT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd -- "${SCRIPT_DIR}/../.." && pwd)"

fail() { echo "ERROR: $*" >&2; exit 1; }
command -v apt-get >/dev/null 2>&1 || fail "This installer supports Ubuntu 24.04."
[[ -f "$REPO_ROOT/docker-compose.yml" && -f "$REPO_ROOT/.env.example" ]] || fail "Run this script from a complete ZY4 Nexus source checkout."
[[ $EUID -eq 0 ]] || fail "Run with sudo: sudo bash infrastructure/scripts/install.sh"

. /etc/os-release
[[ "${ID:-}" == "ubuntu" && "${VERSION_ID:-}" == "24.04" ]] || fail "Detected ${PRETTY_NAME:-unknown}. This installer currently targets Ubuntu 24.04."

echo "[1/7] Installing host prerequisites..."
export DEBIAN_FRONTEND=noninteractive
apt-get update
apt-get install -y ca-certificates curl openssl git

echo "[2/7] Installing Docker Engine and Compose plugin..."
if ! command -v docker >/dev/null 2>&1; then
  curl -fsSL https://get.docker.com | sh
fi
if ! docker compose version >/dev/null 2>&1; then
  if apt-cache show docker-compose-plugin >/dev/null 2>&1; then
    apt-get install -y docker-compose-plugin
  else
    curl -fsSL https://get.docker.com | sh
  fi
fi
systemctl enable --now docker
docker compose version >/dev/null || fail "Docker Compose plugin is unavailable."

echo "[3/7] Installing source to ${INSTALL_DIR}..."
mkdir -p "$INSTALL_DIR" "$DATA_DIR/volumes" "$DATA_DIR/backups"
if [[ "$REPO_ROOT" != "$INSTALL_DIR" ]]; then
  tar --exclude='./.env' --exclude='./.git' --exclude='node_modules' --exclude='*/node_modules' \
      --exclude='.next' --exclude='*/.next' --exclude='dist' --exclude='*/dist' \
      -cf - -C "$REPO_ROOT" . | tar -xf - -C "$INSTALL_DIR"
fi
chown -R 10001:10001 "$DATA_DIR"
chmod 750 "$DATA_DIR" "$DATA_DIR/volumes" "$DATA_DIR/backups"

echo "[4/7] Creating environment and unique secrets..."
if [[ ! -f "$INSTALL_DIR/.env" ]]; then
  cp "$INSTALL_DIR/.env.example" "$INSTALL_DIR/.env"
  set_secret() {
    local key="$1" value="$2"
    if grep -qE "^(${key})=" "$INSTALL_DIR/.env"; then
      sed -i "s|^${key}=.*|${key}=${value}|" "$INSTALL_DIR/.env"
    else
      printf '%s=%s\n' "$key" "$value" >> "$INSTALL_DIR/.env"
    fi
  }
  set_secret NODE_ENV development
  set_secret APP_URL "http://localhost"
  set_secret CORS_ORIGINS "http://localhost"
  set_secret POSTGRES_PASSWORD "$(openssl rand -hex 32)"
  set_secret REDIS_PASSWORD "$(openssl rand -hex 32)"
  set_secret JWT_ACCESS_SECRET "$(openssl rand -hex 32)"
  set_secret JWT_REFRESH_SECRET "$(openssl rand -hex 32)"
  set_secret SESSION_SECRET "$(openssl rand -hex 32)"
  set_secret CSRF_SECRET "$(openssl rand -hex 32)"
  set_secret ENCRYPTION_KEY "$(openssl rand -hex 32)"
  set_secret AGENT_TOKEN "$(openssl rand -hex 32)"
  set_secret AGENT_HMAC_SECRET "$(openssl rand -hex 32)"
  set_secret AGENT_DATA_ROOT "$DATA_DIR/volumes"
  set_secret AGENT_BACKUP_ROOT "$DATA_DIR/backups"
  chmod 600 "$INSTALL_DIR/.env"
else
  echo "Existing .env found; preserving configured values."
fi
ensure_default() {
  local key="$1" value="$2"
  if ! grep -qE "^(${key})=" "$INSTALL_DIR/.env"; then
    printf '%s=%s\n' "$key" "$value" >> "$INSTALL_DIR/.env"
  fi
}
ensure_default NODE_AGENT_URL "http://node-agent:8080"
ensure_default AGENT_NODE_ID "node-primary-01"
ensure_default AGENT_DATA_ROOT "$DATA_DIR/volumes"
ensure_default AGENT_BACKUP_ROOT "$DATA_DIR/backups"
chmod 600 "$INSTALL_DIR/.env"

echo "[5/7] Validating Compose configuration..."
cd "$INSTALL_DIR"
docker compose config --quiet

echo "[6/7] Building and starting ZY4 Nexus..."
docker compose up -d --build

echo "[7/7] Waiting for API and web services..."
api_ready=0
web_ready=0
agent_ready=0
for attempt in $(seq 1 60); do
  if curl -fsS http://127.0.0.1/api/v1/health >/dev/null 2>&1; then api_ready=1; fi
  if curl -fsS http://127.0.0.1/ >/dev/null 2>&1; then web_ready=1; fi
  if docker compose exec -T node-agent node -e 'fetch("http://127.0.0.1:8080/health").then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))' >/dev/null 2>&1; then agent_ready=1; fi
  [[ "$api_ready" -eq 1 && "$web_ready" -eq 1 && "$agent_ready" -eq 1 ]] && break
  sleep 5
done
if [[ "$api_ready" -ne 1 || "$web_ready" -ne 1 || "$agent_ready" -ne 1 ]]; then
  docker compose ps
  docker compose logs --tail=100 api web node-agent nginx
  fail "API, web, or bundled node-agent health check failed. Review the logs above."
fi

PUBLIC_IP="$(curl -4fsS --max-time 5 https://api.ipify.org 2>/dev/null || true)"
echo
echo "=============================================================="
echo " ZY4 Nexus evaluation stack is running."
echo " URL: http://${PUBLIC_IP:-SERVER-IP}/"
echo " Install directory: $INSTALL_DIR"
echo " Status: cd $INSTALL_DIR && docker compose ps"
echo " Logs:   cd $INSTALL_DIR && docker compose logs -f"
echo " Stop:   cd $INSTALL_DIR && docker compose down"
echo "=============================================================="
echo "IMPORTANT: Evaluation build only. API application data is memory-only."
echo "Do not expose this host to customers or store real customer data."
echo "TLS is not configured; configure HTTPS before public use."
echo "Open the URL and choose Register. The first registered user becomes superadmin."
echo
