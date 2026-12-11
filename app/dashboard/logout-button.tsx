'use client';

import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { clearActiveOfflineProfile } from '@/lib/offline/offline-auth';

export function LogoutButton() {
  const router = useRouter();
  const [error, setError] = useState('');
  async function signOut() {
    setError('');
    try {
      const response = await fetch('/api/auth/logout', { method: 'POST' });
      if (!response.ok) throw new Error('Sign out could not be completed.');
      await clearActiveOfflineProfile();
      router.replace('/login');
      router.refresh();
    } catch { setError('Reconnect to sign out.'); }
  }
  return <><button className="text-button" onClick={() => void signOut}>Sign out</button>{error && <span className="sr-only" role="status">{error}</span>}</>;
}
