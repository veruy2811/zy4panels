'use client';

import { useCallback, useEffect, useState } from 'react';
import { useParams } from 'next/navigation';
import { AppShell } from '@/components/layout/AppShell';
import { apiFetch } from '@/lib/api';

export default function ServerConsolePage() {
  const params = useParams<{ id: string }>();
  const serverId = params.id;
  const [logs, setLogs] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const refresh = useCallback(async () => {
    setBusy(true);
    try {
      const result = await apiFetch<{ logs: string }>(`/servers/${serverId}/console`, {
        method: 'POST',
        body: JSON.stringify({ tail: 300 }),
      });
      setLogs(result.logs);
      setError('');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to read container logs');
    } finally {
      setBusy(false);
    }
  }, [serverId]);

  useEffect(() => { refresh(); }, [refresh]);

  return (
    <AppShell title="Container Console Logs" subtitle={`Server ${serverId} • read-only output from Docker Engine`}>
      {error && <div className="nexus-panel mb-4 border-nexus-rose/40 p-3 text-sm text-nexus-rose">{error}</div>}
      <section className="nexus-panel p-4">
        <div className="mb-3 flex items-center justify-between">
          <p className="text-xs text-slate-400">Last 300 output lines</p>
          <button onClick={refresh} disabled={busy} className="nexus-btn-primary">{busy ? 'Refreshing…' : 'Refresh logs'}</button>
        </div>
        <pre className="min-h-[32rem] overflow-auto whitespace-pre-wrap break-words rounded-xl border border-slate-800 bg-[#080c13] p-4 font-mono text-xs leading-5 text-emerald-300">{logs || 'No output available yet.'}</pre>
        <p className="mt-3 text-[11px] text-slate-500">This is read-only container output. Interactive terminal/PTY and WebSocket input are not implemented yet.</p>
      </section>
    </AppShell>
  );
}
