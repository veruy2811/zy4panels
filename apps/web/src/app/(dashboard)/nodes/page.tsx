'use client';
import { useEffect, useState } from 'react';
import { AppShell } from '@/components/layout/AppShell';
import { apiFetch } from '@/lib/api';

export default function NodesPage() {
  const [nodes, setNodes] = useState<any[]>([]);
  const [name, setName] = useState('');
  const [slug, setSlug] = useState('node-primary-01');
  const [fqdn, setFqdn] = useState('');
  const [kvm, setKvm] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function load() {
    try { const d = await apiFetch<{ nodes: any[] }>('/nodes'); setNodes(d.nodes); setError(null); } catch (e: any) { setError(e.message); }
  }
  useEffect(() => { load(); }, []);

  async function addNode(e: React.FormEvent) {
    e.preventDefault();
    try {
      await apiFetch('/nodes', { method: 'POST', body: JSON.stringify({ name, slug, fqdn, supports_kvm: kvm, cpu_cores: 16, ram_total_mb: 65536, disk_total_gb: 1000 }) });
      setName(''); setSlug(''); setFqdn(''); load();
    } catch (e: any) { setError(e.message); }
  }

  async function setStatus(id: string, status: string) {
    await apiFetch(`/nodes/${id}/status`, { method: 'PATCH', body: JSON.stringify({ status }) }).catch((e) => setError(e.message));
    load();
  }

  return (
    <AppShell title="Node Explorer" subtitle="Register ZY4 Nexus Agent nodes, monitor health, and toggle maintenance/draining.">
      <form onSubmit={addNode} className="nexus-panel mb-6 flex flex-wrap items-center gap-3 p-4">
        <input value={name} onChange={(e) => setName(e.target.value)} required placeholder="Node name" className="rounded-xl border border-slate-700 bg-obsidian-800 px-3 py-2 text-sm text-white" />
        <input value={slug} onChange={(e) => setSlug(e.target.value)} required placeholder="node-primary-01" className="rounded-xl border border-slate-700 bg-obsidian-800 px-3 py-2 text-sm text-white" />
        <input value={fqdn} onChange={(e) => setFqdn(e.target.value)} required placeholder="node-01.example.com" className="rounded-xl border border-slate-700 bg-obsidian-800 px-3 py-2 text-sm text-white" />
        <label className="flex items-center gap-2 text-xs text-slate-300"><input type="checkbox" checked={kvm} onChange={(e) => setKvm(e.target.checked)} /> KVM Enabled</label>
        <button className="nexus-btn-primary">Register Node</button>
      </form>
      {error && <p className="mb-4 text-sm text-nexus-rose">{error}</p>}
      <div className="grid gap-4 md:grid-cols-2">
        {nodes.length === 0 && <div className="nexus-panel p-6 text-sm text-slate-400">No nodes registered yet.</div>}
        {nodes.map((n) => (
          <div key={n.id} className="nexus-panel p-5">
            <div className="flex justify-between">
              <h3 className="font-semibold text-white">{n.name}</h3>
              <span className="font-mono text-xs text-nexus-emerald">{n.status}</span>
            </div>
            <p className="mt-1 text-xs text-slate-400">{n.fqdn} • Docker: {String(n.supports_docker)} • KVM: {String(n.supports_kvm)}</p>
            <div className="mt-3 flex gap-2">
              {['online', 'maintenance', 'draining'].map((st) => (
                <button key={st} onClick={() => setStatus(n.id, st)} className="rounded-lg border border-slate-700 px-2.5 py-1 text-xs hover:border-nexus-cyan">{st}</button>
              ))}
            </div>
          </div>
        ))}
      </div>
    </AppShell>
  );
}
