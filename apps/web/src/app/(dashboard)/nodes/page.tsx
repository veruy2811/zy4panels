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
  const [agentUrl, setAgentUrl] = useState('');
  const [cpuCores, setCpuCores] = useState('4');
  const [ramMb, setRamMb] = useState('8192');
  const [diskGb, setDiskGb] = useState('100');
  const [error, setError] = useState<string | null>(null);

  async function load() {
    try { const d = await apiFetch<{ nodes: any[] }>('/nodes'); setNodes(d.nodes); setError(null); } catch (e: any) { setError(e.message); }
  }
  useEffect(() => { load(); }, []);

  async function addNode(e: React.FormEvent) {
    e.preventDefault();
    try {
      await apiFetch('/nodes', { method: 'POST', body: JSON.stringify({ name, slug, fqdn, agent_url: agentUrl.trim() || undefined, supports_kvm: kvm, cpu_cores: Number(cpuCores), ram_total_mb: Number(ramMb), disk_total_gb: Number(diskGb) }) });
      setName(''); setSlug(''); setFqdn(''); setAgentUrl(''); load();
    } catch (e: any) { setError(e.message); }
  }

  async function setStatus(id: string, status: string) {
    await apiFetch(`/nodes/${id}/status`, { method: 'PATCH', body: JSON.stringify({ status }) }).catch((e) => setError(e.message));
    load();
  }

  return (
    <AppShell title="Node Explorer" subtitle="Register node agents, set schedulable capacity, and monitor live heartbeat status. Leave Agent URL empty for the bundled local agent.">
      <form onSubmit={addNode} className="nexus-panel mb-6 flex flex-wrap items-center gap-3 p-4">
        <input value={name} onChange={(e) => setName(e.target.value)} required placeholder="Node name" className="rounded-xl border border-slate-700 bg-obsidian-800 px-3 py-2 text-sm text-white" />
        <input value={slug} onChange={(e) => setSlug(e.target.value)} required placeholder="node-primary-01" className="rounded-xl border border-slate-700 bg-obsidian-800 px-3 py-2 text-sm text-white" />
        <input value={fqdn} onChange={(e) => setFqdn(e.target.value)} required placeholder="Node IP / FQDN" className="rounded-xl border border-slate-700 bg-obsidian-800 px-3 py-2 text-sm text-white" />
        <input value={agentUrl} onChange={(e) => setAgentUrl(e.target.value)} placeholder="Agent URL (optional for bundled node)" className="min-w-64 rounded-xl border border-slate-700 bg-obsidian-800 px-3 py-2 text-sm text-white" />
        <input type="number" min="1" max="512" value={cpuCores} onChange={(e) => setCpuCores(e.target.value)} required aria-label="CPU cores" placeholder="CPU cores" className="w-28 rounded-xl border border-slate-700 bg-obsidian-800 px-3 py-2 text-sm text-white" />
        <input type="number" min="512" max="2097152" value={ramMb} onChange={(e) => setRamMb(e.target.value)} required aria-label="RAM MB" placeholder="RAM MB" className="w-32 rounded-xl border border-slate-700 bg-obsidian-800 px-3 py-2 text-sm text-white" />
        <input type="number" min="1" max="1048576" value={diskGb} onChange={(e) => setDiskGb(e.target.value)} required aria-label="Disk GB" placeholder="Disk GB" className="w-28 rounded-xl border border-slate-700 bg-obsidian-800 px-3 py-2 text-sm text-white" />
        <label className="flex items-center gap-2 text-xs text-slate-300"><input type="checkbox" checked={kvm} onChange={(e) => setKvm(e.target.checked)} /> KVM Enabled</label>
        <button className="nexus-btn-primary">Register Node</button>
      </form>
      {error && <p className="mb-4 text-sm text-nexus-rose">{error}</p>}
      <div className="mb-3 flex justify-end"><button onClick={load} className="rounded-lg border border-slate-700 px-3 py-2 text-xs text-slate-300 hover:border-nexus-cyan">Refresh nodes</button></div>
      <div className="grid gap-4 md:grid-cols-2">
        {nodes.length === 0 && <div className="nexus-panel p-6 text-sm text-slate-400">No nodes registered yet.</div>}
        {nodes.map((n) => (
          <div key={n.id} className="nexus-panel p-5">
            <div className="flex justify-between">
              <h3 className="font-semibold text-white">{n.name}</h3>
              <span className={`rounded-full border px-2 py-1 font-mono text-[11px] ${n.status === 'online' ? 'border-emerald-500/30 text-emerald-400' : n.status === 'maintenance' ? 'border-amber-500/30 text-amber-400' : 'border-slate-600 text-slate-400'}`}>{n.status}</span>
            </div>
            <p className="mt-1 text-xs text-slate-400">{n.fqdn} • Docker: {String(n.supports_docker)} • KVM: {String(n.supports_kvm)}</p>
            <div className="mt-3 grid grid-cols-3 gap-2">
              <div className="rounded-lg bg-obsidian-800 p-2"><p className="text-[10px] uppercase text-slate-500">CPU</p><p className="text-sm font-semibold text-white">{n.cpu_cores ?? '—'} cores</p></div>
              <div className="rounded-lg bg-obsidian-800 p-2"><p className="text-[10px] uppercase text-slate-500">RAM</p><p className="text-sm font-semibold text-white">{n.ram_total_mb ? `${(n.ram_total_mb / 1024).toFixed(1)} GB` : '—'}</p></div>
              <div className="rounded-lg bg-obsidian-800 p-2"><p className="text-[10px] uppercase text-slate-500">Disk</p><p className="text-sm font-semibold text-white">{n.disk_total_gb ?? '—'} GB</p></div>
            </div>
            <p className="mt-3 text-[11px] text-slate-500">Agent {n.agent_version || 'not reported'} • Last heartbeat: {n.last_heartbeat_at ? new Date(n.last_heartbeat_at).toLocaleString() : 'waiting for heartbeat'}</p>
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
