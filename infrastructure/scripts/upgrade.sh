#!/usr/bin/env bash
set -euo pipefail
INSTALL_DIR="/opt/zy4-nexus"
cd "$INSTALL_DIR"
echo "Pulling latest images and rebuilding ZY4 Nexus..."
docker compose build
docker compose up -d
echo "Running database migrations..."
docker compose exec -T api node packages/database/src/migrate.js
echo "Upgrade complete."
