'use client';

import { useState, type FormEvent } from 'react';
import { useRouter } from 'next/navigation';

export function LoginForm() {
  const [busy, setBusy] = useState(false), [error, setError] = useState('');
  const router = useRouter();
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); setBusy(true); setError('');
    const data = new FormData(event.currentTarget);
    try {
      const response = await fetch('/api/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username: data.get('username'), password: data.get('password') }) });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || 'Sign in failed.');
      router.replace('/dashboard');
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'Sign in failed.'); setBusy(false); }
  }
  return <form className="auth-form" onSubmit={submit}><label>Username or email<input name="username" required minLength={3} maxLength={254} autoComplete="username" autoFocus /></label><label>Password<input name="password" type="password" required autoComplete="current-password" /></label>{error && <p className="form-error" role="alert">{error}</p>}<button className="primary-link form-submit" disabled={busy}>{busy ? 'Signing in…' : 'Sign in'}</button></form>;
}
