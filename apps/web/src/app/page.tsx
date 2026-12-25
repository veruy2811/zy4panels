'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { getApiHealth, type ApiHealth } from '@/lib/api';

const MODULES = [
  { href: '/infrastructure', title: 'Unified Infrastructure', desc: 'Containers, game servers, and KVM virtual machines in one view.' },
  { href: '/nodes', title: 'Node Explorer', desc: 'Heartbeat health, maintenance mode, draining, and telemetry.' },
  { href: '/vms', title: 'VM Workspace', desc: 'KVM/libvirt lifecycle, ISOs, snapshots, and guest console.' },
  { href: '/topology', title: 'Infrastructure Topology', desc: 'Live relationships across nodes, networks, workloads, and storage.' },
  { href: '/analytics', title: 'Resource Forecasting', desc: 'Historical telemetry and OLS capacity exhaustion projections.' },
  { href: '/automation', title: 'Automation Engine', desc: 'Event-triggered workflows with condition matching and actions.' },
  { href: '/marketplace', title: 'Service Marketplace', desc: 'Configurable hosting plans and game server template catalog.' },
  { href: '/billing', title: 'Billing & Invoices', desc: 'Monthly/hourly metering, coupons, credits, and payment status.' },
  { href: '/storage', title: 'Storage Backends', desc: 'Local, NFS, S3, and remote backup destination management.' },
  { href: '/users', title: 'Users & RBAC', desc: 'Accounts, sub-users, 2FA, sessions, and audit logs.' },
  { href: '/admin', title: 'Admin Control Center', desc: 'Global settings, announcements, maintenance, and job queues.' },
  { href: '/developer', title: 'Developer API & Webhooks', desc: 'Scoped API keys, OpenAPI specs, and webhook endpoints.' },
];

export default function HomePage() {
  const [health, setHealth] = useState<ApiHealth | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    getApiHealth()
      .then((data) => {
        setHealth(data);
        setError(null);
      })
      .catch((err) => setError(err.message))
      .finally(() => setLoading(false));
  }, []);

  return (
    <main className="min-h-screen bg-[radial-gradient(ellipse_at_top,_rgba(6,182,212,0.12),_transparent_50%),radial-gradient(ellipse_at_bottom_right,_rgba(139,92,246,0.12),_transparent_45%)] px-6 py-8">
      <div className="mx-auto max-w-7xl space-y-8">
        <header className="nexus-panel nexus-glow flex flex-col gap-4 p-6 md:flex-row md:items-center md:justify-between">
          <div>
            <div className="mb-2 inline-flex items-center gap-2 rounded-full border border-nexus-cyan/30 bg-nexus-cyan/10 px-3 py-1 text-xs font-medium text-nexus-cyan">
              <span className="h-2 w-2 rounded-full bg-nexus-cyan" />
              ZY4 Nexus Control Plane
            </div>
            <h1 className="text-3xl font-bold tracking-tight text-white">
              Unified Infrastructure Operations
            </h1>
            <p className="mt-1 text-sm text-slate-400">
              Manage game servers, Docker containers, KVM virtual machines, and multi-node clusters from one dark-first workspace.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-3">
            <Link href="/login" className="rounded-xl border border-slate-700 px-4 py-2 text-sm text-slate-200 hover:border-nexus-cyan">
              Sign In
            </Link>
            <Link href="/infrastructure" className="nexus-btn-primary">
              Open Workspace
            </Link>
          </div>
        </header>

        <section className="nexus-panel p-5">
          <h2 className="text-sm font-semibold uppercase tracking-wider text-slate-400">
            Live Backend Connectivity
          </h2>
          {loading && <p className="mt-2 text-sm text-slate-300">Checking ZY4 Nexus API health…</p>}
          {!loading && error && (
            <p className="mt-2 text-sm text-nexus-rose">
              API unreachable: {error}. Start the backend (`npm run dev:api` or `docker compose up -d`) to connect live metrics.
            </p>
          )}
          {!loading && health && (
            <div className="mt-3 grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-5">
              <div className="rounded-xl border border-slate-800 bg-obsidian-800/60 p-4">
                <p className="text-xs text-slate-400">API Status</p>
                <p className="mt-1 font-mono text-lg font-semibold text-nexus-emerald">{health.status.toUpperCase()}</p>
              </div>
              <div className="rounded-xl border border-slate-800 bg-obsidian-800/60 p-4">
                <p className="text-xs text-slate-400">Version</p>
                <p className="mt-1 font-mono text-lg font-semibold text-white">{health.version}</p>
              </div>
              <div className="rounded-xl border border-slate-800 bg-obsidian-800/60 p-4">
                <p className="text-xs text-slate-400">PostgreSQL Connection</p>
                <p className="mt-1 font-mono text-lg font-semibold text-nexus-cyan">
                  {health.database_connected ? 'CONNECTED' : 'DISCONNECTED'}
                </p>
              </div>
              <div className="rounded-xl border border-slate-800 bg-obsidian-800/60 p-4">
                <p className="text-xs text-slate-400">Application Data Store</p>
                <p className="mt-1 font-mono text-lg font-semibold text-nexus-amber">
                  {health.database_used_for_application_state ? 'POSTGRESQL' : 'MEMORY ONLY'}
                </p>
              </div>
              <div className="rounded-xl border border-slate-800 bg-obsidian-800/60 p-4">
                <p className="text-xs text-slate-400">Payment Provider</p>
                <p className="mt-1 font-mono text-lg font-semibold text-nexus-amber">
                  {health.payment_provider.toUpperCase()}
                </p>
              </div>
            </div>
          )}
        </section>

        <section>
          <h2 className="mb-4 text-lg font-semibold text-white">Platform Modules</h2>
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-3">
            {MODULES.map((m) => (
              <Link
                key={m.href}
                href={m.href}
                className="nexus-panel group p-5 transition hover:border-nexus-blue/60"
              >
                <h3 className="font-semibold text-white group-hover:text-nexus-cyan">
                  {m.title}
                </h3>
                <p className="mt-1.5 text-sm text-slate-400">{m.desc}</p>
              </Link>
            ))}
          </div>
        </section>
      </div>
    </main>
  );
}
