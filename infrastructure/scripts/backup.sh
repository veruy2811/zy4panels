#!/usr/bin/env bash
set -euo pipefail

BACKUP_ROOT="${AGENT_BACKUP_ROOT:-/var/lib/zy4-nexus/backups}"
STAMP="$(date -u +%Y%m%dT%H%M%SZ)"
OUT_DIR="${BACKUP_ROOT}/platform-${STAMP}"

mkdir -p "$OUT_DIR"
echo "Backing up PostgreSQL database to ${OUT_DIR}/zy4_nexus.sql.gz..."
docker compose exec -T postgres pg_dump -U "${POSTGRES_USER:-zy4_admin}" "${POSTGRES_DB:-zy4_nexus}" | gzip > "${OUT_DIR}/zy4_nexus.sql.gz"
sha256sum "${OUT_DIR}/zy4_nexus.sql.gz" > "${OUT_DIR}/zy4_nexus.sql.gz.sha256"
echo "Backup complete and checksum recorded at ${OUT_DIR}."
