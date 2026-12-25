#!/usr/bin/env bash
set -euo pipefail
echo "Checking ZY4 Nexus API health..."
curl -fsS http://127.0.0.1:4000/api/v1/health | jq .
echo "Checking ZY4 Nexus Node Agent health..."
curl -fsS http://127.0.0.1:8080/health | jq .
