'use client';

import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { apiFetch, setStoredToken } from '@/lib/api';

const NAV = [
  { href: '/', label: 'Overview' },
  { href: '/infrastructure', label: 'Infrastructure' },
  { href: '/nodes', label: 'Nodes' },
  { href: '/vms', label: 'Virtual Machines' },
  { href: '/topology', label: 'Topology' },
  { href: '/analytics', label: 'Forecasting' },
  { href: '/automation', label: 'Automation' },
  { href: '/marketplace', label: 'Templates & Plans' },
  { href: '/billing', label: 'Billing' },
  { href: '/storage', label: 'Storage' },
  { href: '/users', label: 'Users & RBAC' },
  { href: '/admin', label: 'Admin Center' },
  { href: '/developer', label: 'API & Webhooks' },
  { href: '/notifications', label: 'Notifications' },
];

export function AppShell({ title, subtitle, children }: { title: string; subtitle?: string; children: React.ReactNode }) {
  const pathname = usePathname();
  const router = useRouter();

  async function handleLogout() {
    await apiFetch('/auth/logout', { method: 'POST' }).catch(() => null);
    setStoredToken(null);
    router.push('/login');
  }

  return (
    <div className="min-h-screen bg-obsidian-950 text-slate-100 md:flex">
      <aside className="w-full border-b border-slate-800/80 bg-obsidian-900/95 p-4 md:min-h-screen md:w-64 md:border-b-0 md:border-r">
        <div className="mb-6 flex items-center justify-between">
          <Link href="/" className="flex items-center gap-2.5">
            <span className="h-3 w-3 rounded-full bg-gradient-to-tr from-nexus-cyan via-nexus-blue to-nexus-violet" />
            <span className="text-lg font-bold tracking-tight text-white">ZY4 Nexus</span>
          </Link>
        </div>
        <nav className="grid grid-cols-2 gap-1 md:grid-cols-1">
          {NAV.map((item) => {
            const active = pathname === item.href;
            return (
              <Link
                key={item.href}
                href={item.href}
                className={`rounded-xl px-3 py-2 text-sm transition ${
                  active
                    ? 'bg-gradient-to-r from-nexus-cyan/20 to-nexus-violet/20 font-medium text-nexus-cyan ring-1 ring-nexus-cyan/30'
                    : 'text-slate-400 hover:bg-obsidian-800 hover:text-slate-100'
                }`}
              >
                {item.label}
              </Link>
            );
          })}
        </nav>
        <div className="mt-6 border-t border-slate-800 pt-4">
          <button
            onClick={handleLogout}
            className="w-full rounded-xl border border-slate-700 px-3 py-2 text-left text-xs text-slate-300 hover:border-nexus-rose hover:text-nexus-rose"
          >
            Sign Out
          </button>
        </div>
      </aside>
      <main className="flex-1 p-6 md:p-8">
        <header className="mb-6">
          <h1 className="text-2xl font-bold text-white">{title}</h1>
          {subtitle && <p className="mt-1 text-sm text-slate-400">{subtitle}</p>}
        </header>
        {children}
      </main>
    </div>
  );
}
