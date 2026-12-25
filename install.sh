#!/usr/bin/env bash
set -Eeuo pipefail

ROOT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
INSTALLER="$ROOT_DIR/infrastructure/scripts/install.sh"

if [[ $EUID -ne 0 ]]; then
  exec sudo -E bash "$INSTALLER" "$@"
fi

exec bash "$INSTALLER" "$@"
