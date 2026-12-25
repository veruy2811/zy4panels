'use client';
import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { apiFetch, setStoredToken } from '@/lib/api';

export default function LoginPage() {
  const router = useRouter();
  const [mode, setMode] = useState<'login' | 'register'>('login');
  const [email, setEmail] = useState('');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [totp, setTotp] = useState('');
  const [needs2fa, setNeeds2fa] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      const endpoint = mode === 'login' ? '/auth/login' : '/auth/register';
      const body = mode === 'login' ? { email, password, totp_code: totp || undefined } : { email, username, password };
      const data = await apiFetch<{ access_token: string }>(endpoint, { method: 'POST', body: JSON.stringify(body) });
      setStoredToken(data.access_token);
      router.push('/infrastructure');
    } catch (err: any) {
      if (String(err.message).includes('2FA')) setNeeds2fa(true);
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }

  return (
    <main className="flex min-h-screen items-center justify-center bg-obsidian-950 p-6">
      <div className="nexus-panel nexus-glow w-full max-w-md p-8">
        <h1 className="text-2xl font-bold text-white">ZY4 Nexus</h1>
        <p className="mt-1 text-sm text-slate-400">{mode === 'login' ? 'Sign in to your control plane' : 'Create an account (first user becomes superadmin)'}</p>
        <form onSubmit={onSubmit} className="mt-6 space-y-4">
          <input type="email" required placeholder="Email" value={email} onChange={(e) => setEmail(e.target.value)} className="w-full rounded-xl border border-slate-700 bg-obsidian-800 px-3 py-2.5 text-sm text-white" />
          {mode === 'register' && (
            <input type="text" required minLength={3} placeholder="Username" value={username} onChange={(e) => setUsername(e.target.value)} className="w-full rounded-xl border border-slate-700 bg-obsidian-800 px-3 py-2.5 text-sm text-white" />
          )}
          <input type="password" required minLength={10} placeholder="Password (min 10 chars)" value={password} onChange={(e) => setPassword(e.target.value)} className="w-full rounded-xl border border-slate-700 bg-obsidian-800 px-3 py-2.5 text-sm text-white" />
          {needs2fa && (
            <input type="text" placeholder="6-digit 2FA TOTP code" value={totp} onChange={(e) => setTotp(e.target.value)} className="w-full rounded-xl border border-nexus-cyan bg-obsidian-800 px-3 py-2.5 text-sm text-white" />
          )}
          {error && <p className="text-sm text-nexus-rose">{error}</p>}
          <button disabled={loading} className="nexus-btn-primary w-full py-2.5">{loading ? 'Please wait…' : mode === 'login' ? 'Sign In' : 'Register'}</button>
        </form>
        <button onClick={() => setMode(mode === 'login' ? 'register' : 'login')} className="mt-4 w-full text-center text-xs text-nexus-cyan hover:underline">
          {mode === 'login' ? 'Need an account? Register' : 'Already have an account? Sign in'}
        </button>
      </div>
    </main>
  );
}
