'use client';

import { useState, type FormEvent } from 'react';
import { useRouter } from 'next/navigation';

export function SetupForm() {
  const [busy, setBusy] = useState(false), [error, setError] = useState('');
  const router = useRouter();
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); setError('');
    const data = new FormData(event.currentTarget);
    if (data.get('password') !== data.get('confirm')) return setError('Passwords do not match.');
    setBusy(true);
    try {
      const response = await fetch('/api/auth/setup', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ setupToken: data.get('token'), businessName: data.get('business'), ownerName: data.get('owner'), username: data.get('username'), password: data.get('password') }) });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || 'Setup could not be completed.');
      router.replace('/dashboard');
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'Setup could not be completed.'); setBusy(false); }
  }
  return <form className="auth-form" onSubmit={submit}>
    <label>Business name<input name="business" required minLength={2} maxLength={120} defaultValue="Blue Water Aquarium" autoComplete="organization" /></label>
    <label>Owner name<input name="owner" required minLength={2} maxLength={120} autoComplete="name" /></label>
    <label>Owner username<input name="username" type="text" required minLength={3} maxLength={254} autoComplete="username" /></label>
    <label>One-time setup token<input name="token" type="password" required minLength={32} autoComplete="off" /></label>
    <label>Password <small>(at least 12 characters)</small><input name="password" type="password" required minLength={12} maxLength={256} autoComplete="new-password" /></label>
    <label>Confirm password<input name="confirm" type="password" required minLength={12} maxLength={256} autoComplete="new-password" /></label>
    {error && <p className="form-error" role="alert">{error}</p>}<button className="primary-link form-submit" disabled={busy}>{busy ? 'Setting up…' : 'Create owner workspace'}</button>
  </form>;
}
