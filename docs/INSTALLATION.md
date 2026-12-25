# ZY4 Nexus — Installation Guide (Ubuntu Server 22.04 / 24.04)

## Important status notice

This branch is for **private development evaluation only**. The API currently uses memory-only application storage; PostgreSQL is not yet the persistence layer for API requests. The API intentionally exits in `NODE_ENV=production`. Do not deploy this build for customers or important workloads. See `docs/PRODUCTION_READINESS.md`.

## Prerequisites
- Fresh Ubuntu Server 22.04 LTS or 24.04 LTS (2+ vCPU, 4GB+ RAM, 30GB+ disk recommended)
- Root or sudo access
- Domain pointed to the server IP for HTTPS via Let's Encrypt / Certbot

## Automated Installation
```bash
unzip ZY4-Nexus-Full-Source.zip
cd zy4-nexus
sudo bash infrastructure/scripts/install.sh
```
The script installs Docker Engine (if missing), creates least-privilege directories under `/var/lib/zy4-nexus`, and generates cryptographically random secrets in `/opt/zy4-nexus/.env`.

## Configure Environment & Start
1. Edit `/opt/zy4-nexus/.env`:
   - Set `APP_URL`, `NEXT_PUBLIC_API_URL`, `NEXT_PUBLIC_WS_URL`
   - Set `INITIAL_ADMIN_EMAIL`, `INITIAL_ADMIN_USERNAME`, `INITIAL_ADMIN_PASSWORD`
2. Start the stack:
   ```bash
   cd /opt/zy4-nexus
   sudo docker compose up -d --build
   ```
3. Run database seed (loads superadmin account and all 10 game server templates):
   ```bash
   sudo docker compose exec api node packages/database/src/seed.js
   ```

## Optional KVM integration

On a trusted Linux virtualization host with libvirt and `/dev/kvm` available, use the optional Compose override:

```bash
sudo docker compose -f docker-compose.yml -f docker-compose.kvm.yml up -d --build
```

The override mounts the host libvirt system socket and `/dev/kvm` into the agent. This grants broad host virtualization control; do not enable it on an untrusted host or expose the agent port publicly.

## Enrolling Additional Nodes
```bash
sudo bash infrastructure/scripts/install-agent.sh <NODE_ID> https://panel.example.com <HMAC_SECRET>
```

## Backups & Upgrades
- Backup PostgreSQL with SHA-256 verification: `sudo bash infrastructure/scripts/backup.sh`
- Upgrade stack & apply migrations: `sudo bash infrastructure/scripts/upgrade.sh`
- Uninstall: `cd /opt/zy4-nexus && sudo docker compose down -v` (remove `-v` to retain database volumes)
