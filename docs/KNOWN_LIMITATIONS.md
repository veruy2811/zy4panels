# ZY4 Nexus — Known Limitations & External Requirements

This document distinguishes implemented code from a production-ready, end-to-end service. Do not treat a module as production-ready solely because an API route, UI page, adapter, or SQL table exists.

## Critical release blockers

1. **Application data is not persisted by the API.** The current API route layer uses JavaScript Maps and arrays from `createMemoryStore()`. PostgreSQL is only checked for connectivity; API reads and writes are not routed through the SQL schema. Health output reports `memory-dev` and `database_used_for_application_state: false`. The API deliberately refuses to start with `NODE_ENV=production` until a real persistent repository layer is implemented. Do not use this build for customer data.
2. **Live console is incomplete.** The full browser terminal + PTY/Docker exec stream is not implemented end-to-end.
3. **Frontend sub-routes remain scaffolded.** Several workspace pages are not complete customer-facing workflows; see `FEATURE_COMPLETION_MATRIX.md`.
4. **Payment gateways are not active.** Checkout returns `503 PAYMENT_PROVIDER_UNCONFIGURED` until a real provider adapter and credentials are implemented.
5. **Production deployment is blocked.** The sample `.env.example` intentionally uses `NODE_ENV=development` so developers can evaluate the volatile prototype. Do not expose it publicly. Production mode fails closed.

## External infrastructure requirements

- PostgreSQL 16 and Redis 7 are defined in Docker Compose, but the API does not yet use PostgreSQL for application state.
- Docker Engine and a protected Docker socket are required for container operations.
- KVM requires a Linux host with `/dev/kvm`, QEMU, and libvirt. The optional `docker-compose.kvm.yml` mounts the libvirt system socket and KVM device into the node agent. This grants powerful host-level control and must only be enabled on a trusted node.
- Windows guests run as KVM virtual machines on Linux hosts. Native Windows containers require Windows Server nodes.
- Email notifications require valid SMTP credentials.
- S3-compatible remote backups require endpoint, bucket, and access credentials.
- A successful image build or unit test does not prove live Docker, KVM, multi-node, or payment integration works.

## Safe evaluation

Use a private test machine, a non-production domain, and disposable data. Keep `NODE_ENV=development` only for local evaluation. Never put customer accounts, payment details, or important server files into this memory-backed build.
