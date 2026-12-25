# ZY4 Nexus — Feature Completion Matrix

 > Status correction: this matrix is a source-code inventory, not proof of production readiness. The API currently uses memory-only Maps/arrays; PostgreSQL is not the API persistence layer. Production startup is intentionally blocked. Hardware and external integrations still require live tests.

| Feature | Frontend | Backend | Database Schema | Integration | Automated Tests | Status |
|---|---|---|---|---|---|---|
| Authentication & Registration | Yes (`/login`) | Yes | Yes (`users`, `sessions`) | Yes | Yes (`e2e-api.test.js`) | Development-only; memory store, no Postgres persistence |
| Two-Factor Authentication (TOTP) | Yes (`/login`) | Yes (`/auth/2fa/*`) | Schema exists | Memory store only | Memory tests only | Development-only; not persistent |
| RBAC & Per-Server Permissions | Yes (`/users`) | Yes (`rbac.js`) | Yes (`server_subusers`) | Yes | Yes | Implemented & Tested |
| API Keys & Scopes | Yes (`/developer`) | Yes (`/api-keys`) | Yes (`api_keys`) | Yes | Yes | Implemented & Tested |
| Node Registration & Heartbeat | Yes (`/nodes`) | Yes (`/nodes`, HMAC) | Schema exists | Memory store only | Not verified end-to-end | Development-only; not persistent |
| Server Management & Lifecycle | Partial | Yes (`/servers/*`) | Schema exists | Memory store only | Not verified end-to-end | Development-only; not persistent |
| File Manager | Directory browser, text editor, upload/download, create/delete, search, rename, copy, chmod, archive | Sandboxed filesystem operations | Per-server disk quota enforcement | Real filesystem adapter | E2E coverage for read/write/upload/download/copy/move/chmod/search/archive/extract/path traversal | Core file operations available; archive extraction remains backend-only and binary edit is download-only |
| Container Console Logs / Interactive PTY | Read-only log viewer | Signed node-agent logs API; PTY pending | N/A | Docker logs endpoint wired | Mock-agent E2E | Interactive terminal, input, resize, and WebSocket PTY remain pending |
| Docker Engine Integration | Via `/infrastructure` | API → signed node agent → Docker Engine | Yes (`servers.container_id`) | Pull/create/start + power/remove wired | Mock-agent E2E + spec tests | Requires live Docker socket/host validation; console PTY pending |
| Game Server Templates (10 games) | Yes (`/marketplace`) | Yes (`/templates`) | Yes (`service_templates`) | Yes | Yes (10/10 valid) | Implemented & Tested |
| KVM / libvirt Virtual Machines | Yes (`/vms`) | Yes (`kvm.js`) | Yes (`vm_snapshots`) | `execFile` virsh adapter | XML unit tested | Requires Linux host with `/dev/kvm` & `libvirt` |
| Smart Resource Scheduler | Via `/infrastructure` | Yes (`scheduler/src`) | Yes (`nodes`) | Yes | Yes | Implemented & Tested |
| Resource Forecasting (OLS) | Yes (`/analytics`) | Yes (`/analytics/forecast`) | Yes (`*_metrics_history`) | Yes | Yes | Implemented & Tested |
| Infrastructure Topology | Yes (`/topology`) | Yes (`/topology`) | Yes (`nodes`, `servers`, `storage_backends`) | Yes | Yes | API & data view ready; interactive canvas graph pending |
| Automation Engine | Yes (`/automation`) | Yes (`/automation/*`) | Yes (`automation_workflows`, `automation_runs`) | Yes | Yes | Implemented & Tested |
| Billing, Metering & Coupons | Yes (`/billing`) | Yes (`/billing/*`) | Yes (`hosting_plans`, `subscriptions`, `invoices`, `coupons`) | Explicit 503 guard | Yes | Math tested; live Stripe/Midtrans requires credentials |
| Storage Backends | Yes (`/storage`) | Yes (`/storage`) | Yes (`storage_backends`) | Yes | Yes | Implemented & Tested (S3/NFS need credentials) |
| Notifications & Webhooks | Yes (`/notifications`, `/developer`) | Yes | Yes (`notifications`, `webhooks`) | Yes | Yes | Implemented & Tested (SMTP needs credentials) |
| Admin Control Center & Audit Logs | Yes (`/admin`) | Yes (`/admin/*`) | Yes (`audit_logs`, `system_settings`, `announcements`) | Yes | Yes | Implemented & Tested |
| Installer & Ops Scripts | N/A | N/A | `migrate.js`, `seed.js` | Ubuntu 24.04 installer, Compose, HTTP proxy | Shell syntax + Compose config CI | Needs live Ubuntu 24.04 host installation test |
| Production deployment | N/A | N/A | N/A | API intentionally blocks `NODE_ENV=production` while storage is memory-only | Not production-tested | Blocked until persistent repository adapter is implemented |
