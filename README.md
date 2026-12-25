# ZY4 Nexus — Next-Generation Unified Hosting Control Platform

ZY4 Nexus is an original, modular, dark-first hosting control platform designed to manage **game servers, Linux containers, Windows workloads, KVM/libvirt virtual machines, multi-node clusters, automation workflows, and customer billing** from one unified control plane.

## Architecture Overview

```text
zy4-nexus/
├── apps/
│   ├── web/              # Next.js 14 + TypeScript + Tailwind CSS (dark-first UI)
│   └── api/              # REST API, HMAC agent gateway, RBAC, rate limiter
├── services/
│   ├── node-agent/       # Dedicated daemon: telemetry, Docker socket, KVM XML/virsh, safe FS
│   ├── scheduler/        # Smart Resource Scheduler + OLS Capacity Exhaustion Forecasting
│   ├── automation/       # Event-based Custom Automation Engine
│   └── billing/          # Metering, coupons, invoices, overdue suspension, payment interface
├── packages/
│   ├── database/         # PostgreSQL 16 schema migration (001_initial_schema.sql) + seed
│   ├── shared/           # Security (HMAC, AES-256-GCM, TOTP, path guard, RBAC, validation)
│   └── sdk/              # Typed REST client SDK
├── infrastructure/
│   ├── docker/           # Hardened Dockerfiles (API, Web, Node Agent)
│   ├── nginx/            # TLS 1.3 reverse proxy + WebSocket upgrade config
│   ├── systemd/          # Systemd unit for Node Agent
│   └── scripts/          # Ubuntu 22.04/24.04 installer, agent enrollment, backup, upgrade
├── templates/games/      # 10 game server templates (MC Java/Bedrock, FiveM, CS2, Rust, etc.)
├── docs/                 # Installation, Security, Known Limitations, OpenAPI 3.1 spec
└── tests/                # Runnable Node.js built-in test suite
```

## Development Evaluation Only (Ubuntu Server 22.04 / 24.04)

```bash
sudo bash infrastructure/scripts/install.sh
sudo nano /opt/zy4-nexus/.env
cd /opt/zy4-nexus && sudo docker compose up -d --build
sudo docker compose exec api node packages/database/src/seed.js
```

**Important:** this is currently a development evaluation build, not a production hosting panel. The API stores application state in memory; a PostgreSQL connection check does not persist API data. The API now refuses to start with `NODE_ENV=production` until a real PostgreSQL repository adapter is implemented. Do not expose this build to customers or use it for real hosting workloads.

See `docs/PRODUCTION_READINESS.md` for the release blockers and acceptance checklist.

## Running Tests Locally

```bash
node --test tests/*.test.js
```

See `docs/INSTALLATION.md`, `docs/SECURITY.md`, and `docs/KNOWN_LIMITATIONS.md` for full deployment and honest capability notes.
