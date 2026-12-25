'use client';
import { useEffect, useState } from 'react';
import Link from 'next/link';
import { AppShell } from '@/components/layout/AppShell';
import { apiFetch } from '@/lib/api';

export default function InfrastructurePage() {
  const [servers, setServers] = useState<any[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [name, setName] = useState('');
  const [type, setType] = useState('game');
  const [image, setImage] = useState('itzg/minecraft-server:latest');
  const [startup, setStartup] = useState('');

  async function load() {
    try {
      const data = await apiFetch<{ servers: any[] }>('/servers');
      setServers(data.servers);
      setError(null);
    } catch (e: any) { setError(e.message); }
  }
  useEffect(() => { load(); }, []);

  async function createServer(e: React.FormEvent) {
    e.preventDefault();
    try {
      await apiFetch('/servers', { method: 'POST', body: JSON.stringify({
        name,
        workload_type: type,
        docker_image: type === 'vm' ? undefined : image,
        startup_command: startup,
        env_vars: type === 'game' ? { EULA: 'TRUE', UID: '1000', GID: '10001' } : {},
        ports: type === 'game' ? [{ container: 25565, host: 25565, protocol: 'tcp' }] : [],
        cpu_limit_pct: 200,
        ram_limit_mb: 2048,
        disk_quota_gb: 20
      }) });
      setName('');
      load();
    } catch (e: any) { setError(e.message); }
  }

  async function power(id: string, action: string) {
    await apiFetch(`/servers/${id}/power`, { method: 'POST', body: JSON.stringify({ action }) }).catch((e) => setError(e.message));
    load();
  }

  async function removeServer(id: string, serverName: string) {
    if (!window.confirm(`Delete workload "${serverName}" and its container data?`)) return;
    try {
      await apiFetch(`/servers/${id}`, { method: 'DELETE' });
      await load();
    } catch (e: any) { setError(e.message); }
  }

  return (
    <AppShell title="Unified Infrastructure" subtitle="Manage game servers, containers, Windows workloads, and KVM VMs in one view.">
      <form onSubmit={createServer} className="nexus-panel mb-6 flex flex-wrap gap-3 p-4">
        <input value={name} onChange={(e) => setName(e.target.value)} required placeholder="Workload name" className="flex-1 rounded-xl border border-slate-700 bg-obsidian-800 px-3 py-2 text-sm text-white" />
        <select value={type} onChange={(e) => {
          const next = e.target.value;
          setType(next);
          if (next === 'game') { setImage('itzg/minecraft-server:latest'); setStartup(''); }
          else if (next === 'linux_container') { setImage('alpine:latest'); setStartup('sleep infinity'); }
          else if (next === 'windows_workload') { setImage('mcr.microsoft.com/windows/servercore:ltsc2022'); setStartup(''); }
        }} className="rounded-xl border border-slate-700 bg-obsidian-800 px-3 py-2 text-sm text-white">
          <option value="game">Game Server</option>
          <option value="linux_container">Linux Container</option>
          <option value="windows_workload">Windows Workload</option>
          <option value="vm">KVM Virtual Machine</option>
        </select>
        {type !== 'vm' && <input value={image} onChange={(e) => setImage(e.target.value)} required placeholder="Docker image (e.g. alpine:latest)" className="min-w-56 flex-1 rounded-xl border border-slate-700 bg-obsidian-800 px-3 py-2 text-sm text-white" />}
        {type !== 'vm' && <input value={startup} onChange={(e) => setStartup(e.target.value)} placeholder="Optional startup command" className="min-w-48 flex-1 rounded-xl border border-slate-700 bg-obsidian-800 px-3 py-2 text-sm text-white" />}
        <button className="nexus-btn-primary">Create Workload</button>
      </form>
      {type === 'vm' && <p className="mb-4 text-xs text-slate-400">KVM VM provisioning is not wired end-to-end yet. Container workloads can be created through the node agent.</p>}
      {type === 'windows_workload' && <p className="mb-4 text-xs text-slate-400">Windows containers need a Windows Server node agent. The bundled agent is Linux-only in this evaluation build.</p>}
      {error && <p className="mb-4 text-sm text-nexus-rose">{error}</p>}
      <div className="grid gap-4 md:grid-cols-2">
        {servers.length === 0 && <div className="nexus-panel p-6 text-sm text-slate-400">No workloads yet. Ensure at least one online node exists in Nodes, then create a workload.</div>}
        {servers.map((s) => (
          <div key={s.id} className="nexus-panel p-5">
            <div className="flex items-center justify-between">
              <h3 className="font-semibold text-white">{s.name}</h3>
              <span className="rounded-full bg-obsidian-800 px-2.5 py-0.5 font-mono text-xs text-nexus-cyan">{s.status}</span>
            </div>
            <p className="mt-1 text-xs text-slate-400">{s.workload_type} • {s.cpu_limit_pct}% CPU • {s.ram_limit_mb} MB RAM • {s.disk_quota_gb} GB Disk</p>
            <div className="mt-4 flex flex-wrap gap-2">
              <Link href={`/servers/${s.id}/files`} className="rounded-lg border border-slate-700 px-3 py-1 text-xs text-slate-200 hover:border-nexus-cyan">Files</Link>
              <Link href={`/servers/${s.id}/console`} className="rounded-lg border border-slate-700 px-3 py-1 text-xs text-slate-200 hover:border-nexus-cyan">Logs</Link>
              {['start', 'restart', 'stop', 'force_stop'].map((act) => (
                <button key={act} onClick={() => power(s.id, act)} className="rounded-lg border border-slate-700 px-3 py-1 text-xs text-slate-200 hover:border-nexus-cyan">{act}</button>
              ))}
              <button onClick={() => removeServer(s.id, s.name)} className="rounded-lg border border-nexus-rose/40 px-3 py-1 text-xs text-nexus-rose hover:border-nexus-rose">Delete</button>
            </div>
          </div>
        ))}
      </div>
    </AppShell>
  );
}
