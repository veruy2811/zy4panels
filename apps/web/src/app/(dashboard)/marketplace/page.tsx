'use client';
import { useEffect, useState } from 'react';
import { AppShell } from '@/components/layout/AppShell';
import { apiFetch } from '@/lib/api';

export default function MarketplacePage() {
  const [templates, setTemplates] = useState<any[]>([]);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    apiFetch<{ templates: any[] }>('/templates').then((d) => setTemplates(d.templates)).catch((e) => setError(e.message));
  }, []);
  return (
    <AppShell title="Game Server Templates & Marketplace" subtitle="Live catalog loaded directly from /templates/games JSON manifests.">
      {error && <p className="mb-4 text-sm text-nexus-rose">{error}</p>}
      <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
        {templates.map((t) => (
          <div key={t.slug} className="nexus-panel p-5">
            <h3 className="font-semibold text-white">{t.name}</h3>
            <p className="mt-1 text-xs text-slate-400">{t.description}</p>
            <p className="mt-3 font-mono text-xs text-nexus-cyan">{t.docker_image}</p>
            <p className="mt-1 text-xs text-slate-500">Min: {t.min_cpu_cores} vCPU • {t.min_ram_mb} MB RAM • {t.min_disk_gb} GB Disk</p>
          </div>
        ))}
      </div>
    </AppShell>
  );
}
