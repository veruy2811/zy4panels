# ZY4 Nexus — Installation Guide (Ubuntu Server 24.04)

## Important status notice

This branch is for **private development evaluation only**. The API currently uses memory-only application storage; PostgreSQL is not yet the persistence layer for API requests. The API intentionally exits in `NODE_ENV=production`. Do not deploy this build for customers or important workloads. See `docs/PRODUCTION_READINESS.md`.

## Prerequisites
- Ubuntu Server 24.04 LTS (4+ vCPU, 8GB+ RAM, 40GB+ disk recommended for a comfortable evaluation)
- Root or sudo access
- Domain pointed to the server IP for HTTPS via Let's Encrypt / Certbot

## Automated Installation
```bash
sudo apt-get update && sudo apt-get install -y git
git clone -b fix/production-foundation https://github.com/veruy2811/zy4panels.git
cd zy4panels
sudo bash install.sh
```
The script installs Docker Engine (if missing), creates least-privilege directories under `/var/lib/zy4-nexus`, and generates cryptographically random secrets in `/opt/zy4-nexus/.env`.

## First Login & Node Enrollment
1. Open the HTTP URL printed by the installer.
2. Register the first account; it becomes the initial superadmin.
3. Open **Nodes** and register the bundled node using slug `node-primary-01`. Leave Agent URL blank. Enter the host's actual schedulable CPU, RAM (MiB), and disk (GiB) capacity.
4. Wait for the signed node heartbeat to mark it online, then create a container workload from **Infrastructure**.

The installer starts the stack automatically. Do not run the old seed command as a substitute for registration; it does not make the API memory store persistent.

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
