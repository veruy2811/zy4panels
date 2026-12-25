# ZY4 Nexus — Installation Guide (Ubuntu Server 22.04 / 24.04)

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

## Enrolling Additional Nodes
```bash
sudo bash infrastructure/scripts/install-agent.sh <NODE_ID> https://panel.example.com <HMAC_SECRET>
```

## Backups & Upgrades
- Backup PostgreSQL with SHA-256 verification: `sudo bash infrastructure/scripts/backup.sh`
- Upgrade stack & apply migrations: `sudo bash infrastructure/scripts/upgrade.sh`
- Uninstall: `cd /opt/zy4-nexus && sudo docker compose down -v` (remove `-v` to retain database volumes)
