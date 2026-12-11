'use client';

import { useState, type FormEvent } from 'react';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import { saveOfflineProfile } from '@/lib/offline/offline-auth';

export function LoginForm() {
  const [busy, setBusy] = useState(false), [error, setError] = useState('');
  const router = useRouter();
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); setBusy(true); setError('');
    const data = new FormData(event.currentTarget);
    try {
      const username = String(data.get('username') || ''), password = String(data.get('password') || '');
      const response = await fetch('/api/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username, password }) });
      const result = await response.json() as { user?: { id: string; username: string; name: string; role: string }; error?: string };
      if (!response.ok) throw new Error(result.error || 'Sign in failed.');
      if (result.user) {
        try { await saveOfflineProfile(result.user, password); } catch { /* Online sign-in remains available when local storage is blocked. */ }
      }
      router.replace('/dashboard');
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'Sign in failed.'); setBusy(false); }
  }
  return <><form className="auth-form" onSubmit={submit}><label>Username or email<input name="username" required minLength={3} maxLength={254} autoComplete="username" autoFocus /></label><label>Password<input name="password" type="password" required autoComplete="current-password" /></label>{error && <p className="form-error" role="alert">{error}</p>}<button className="primary-link form-submit" disabled={busy}>{busy ? 'Signing in…' : 'Sign in'}</button></form><p className="auth-offline-note">After one successful sign-in, this browser can open the offline workspace without a connection.</p><Link className="auth-offline-link" href="/offline">Open offline workspace</Link></>;
}
