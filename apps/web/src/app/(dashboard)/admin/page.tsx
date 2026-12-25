'use client';
import { useEffect, useState } from 'react';
import { AppShell } from '@/components/layout/AppShell';
import { apiFetch } from '@/lib/api';

export default function Page() {
  const [data, setData] = useState<any>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    apiFetch<any>('/admin/audit-logs').then(setData).catch((e) => setError(e.message));
  }, []);
  const items = data && Array.isArray(data['audit_logs']) ? data['audit_logs'] : null;
  return (
    <AppShell title="Admin Control Center" subtitle="Global statistics, maintenance mode, announcements, and audit logs.">
      {error && <div className="nexus-panel border-nexus-rose/40 p-4 text-sm text-nexus-rose">{error}</div>}
      {!error && !data && <div className="nexus-panel p-6 text-sm text-slate-400">Loading live data…</div>}
      {!error && data && items && items.length === 0 && <div className="nexus-panel p-6 text-sm text-slate-400">No audit events recorded yet.</div>}
      {!error && data && (!items || items.length > 0) && (
        <pre className="nexus-panel overflow-x-auto p-5 font-mono text-xs text-nexus-cyan">{JSON.stringify(data, null, 2)}</pre>
      )}
    </AppShell>
  );
}
