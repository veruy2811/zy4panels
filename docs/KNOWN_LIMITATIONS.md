# ZY4 Nexus — Known Limitations & External Requirements

To remain completely transparent, the following items are architected and wired in code but require external infrastructure, credentials, or additional build steps before live production execution:

1. **Live Payment Gateways:** Payment processing is **never faked**. `UnconfiguredPaymentProvider` explicitly throws `503 PAYMENT_PROVIDER_UNCONFIGURED` until you implement and configure real Stripe or Midtrans credentials in `.env`.
2. **External Runtime Dependencies:** PostgreSQL 16, Redis 7, Docker Engine, and `npm install` packages (`pg`, `argon2`, `next`, `react`, `tailwindcss`, `ws`) were not installed/verified against live servers inside the isolated generation sandbox.
3. **KVM/libvirt Hardware Virtualization:** VM lifecycle, ISO mounting, snapshots, and VNC console require Linux hosts with `/dev/kvm`, QEMU, and `libvirt` installed.
4. **Windows Workloads:** Native Windows container hosting requires Windows Server nodes; Linux hosts run Windows guests via KVM/libvirt.
5. **Email / SMTP Notifications:** Requires valid `SMTP_HOST`, `SMTP_USER`, and `SMTP_PASSWORD` credentials.
6. **S3-Compatible Object Storage:** Remote backup storage requires endpoint, bucket, and access keys in `.env`.
7. **Full Frontend Sub-Routes:** The primary dark-first dashboard (`apps/web/src/app/page.tsx`) and typed API client (`apps/web/src/lib/api.ts`) are delivered with live backend connectivity checks; individual workspace sub-route pages (`/infrastructure`, `/nodes`, `/servers/[id]`, `/vms`, `/billing`, etc.) are scaffolded in the directory tree and ready for incremental UI expansion against the OpenAPI spec and PostgreSQL schema.
8. **TypeScript / Next.js Production Build:** Run `npm install && npm run build` on a connected machine or via `docker compose up -d --build` to install dependencies and compile the standalone Next.js bundle.
