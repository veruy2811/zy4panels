# ZY4 Nexus — Unified Hosting Control Platform

ZY4 Nexus is a modular hosting control-plane project for game-server containers, Linux workloads, Windows guests through KVM/libvirt, node monitoring, automation, storage, and billing workflows.

## Ubuntu Server 24.04 quick evaluation

Install Git, clone the repository, and run the installer:

```bash
sudo apt-get update && sudo apt-get install -y git
git clone -b fix/production-foundation https://github.com/veruy2811/zy4panels.git
cd zy4panels
sudo bash install.sh
```

The installer installs Docker Engine and Compose, creates private secrets, prepares persistent host directories, builds the containers, starts the stack, and waits for the API and web health checks.

Open `http://SERVER-IP/` and register the first account. The first registered account receives the superadmin role.

After signing in:
1. Open **Nodes** and register the first node with slug `node-primary-01` (the bundled agent uses this ID by default). Leave Agent URL blank for the bundled agent, set an FQDN label such as `node1.local`, and enter the host's actual CPU, RAM, and disk capacity.
2. Wait for the node agent heartbeat, then open **Infrastructure** and create a workload. Game Server defaults to the Minecraft container image and maps TCP port `25565`.
3. Allow inbound TCP `80` for the panel and TCP `25565` if you want the default Minecraft server reachable. Configure HTTPS before exposing the panel publicly.

Useful commands:

```bash
cd /opt/zy4-nexus
sudo docker compose ps
sudo docker compose logs -f
sudo docker compose restart
sudo docker compose down
```

## Important status

This installer currently deploys an **evaluation build**, not a production hosting panel. API application entities are still stored in process memory; PostgreSQL is not yet the API's persistence layer. API data can be lost on restart. Do not expose this build to customers or store real customer data. The quick installer uses HTTP only; configure TLS before public use.

The current host-evaluation path covers Linux Docker containers, basic file management, and read-only container logs. KVM VM provisioning, Windows workloads, interactive PTY/WebSocket console, full customer billing/payment, SMTP, and S3 backup workflows are not complete. See `docs/PRODUCTION_READINESS.md` and `docs/KNOWN_LIMITATIONS.md` before testing those areas.

## Development checks

```bash
npm install --no-audit --no-fund
npm run test:verify
npm test
```
