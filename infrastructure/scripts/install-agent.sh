#!/usr/bin/env bash
set -euo pipefail

# =============================================================================
# ZY4 Nexus — Node Agent Installer
# =============================================================================
if [[ $EUID -ne 0 ]]; then
  echo "ERROR: Run as root." >&2
  exit 1
fi

NODE_ID="${1:-}"
API_URL="${2:-}"
HMAC_SECRET="${3:-}"

if [[ -z "$NODE_ID" || -z "$API_URL" || -z "$HMAC_SECRET" ]]; then
  echo "Usage: sudo bash install-agent.sh <NODE_ID> <API_URL> <HMAC_SECRET>" >&2
  exit 1
fi

mkdir -p /var/lib/zy4-nexus/volumes /var/lib/zy4-nexus/backups /etc/zy4-nexus
cat > /etc/zy4-nexus/agent.env <<EOF
AGENT_NODE_ID=${NODE_ID}
AGENT_API_URL=${API_URL}
AGENT_HMAC_SECRET=${HMAC_SECRET}
AGENT_PORT=8080
AGENT_DATA_ROOT=/var/lib/zy4-nexus/volumes
AGENT_BACKUP_ROOT=/var/lib/zy4-nexus/backups
DOCKER_SOCKET_PATH=/var/run/docker.sock
LIBVIRT_URI=qemu:///system
EOF
chmod 600 /etc/zy4-nexus/agent.env

cp infrastructure/systemd/zy4-node-agent.service /etc/systemd/system/zy4-node-agent.service
systemctl daemon-reload
systemctl enable --now zy4-node-agent
echo "ZY4 Nexus Node Agent (${NODE_ID}) installed and started."
