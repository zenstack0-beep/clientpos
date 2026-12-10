'use client';

import { useEffect } from 'react';
import { syncPendingOperations } from '@/lib/offline/sync-client';
import { prepareUserSync } from '@/lib/offline/database';

export function OutboxSync({ userId, role }: { userId: string; role: string }) {
  useEffect(() => {
    void prepareUserSync(userId, role).catch(() => undefined);
    const sync = () => { void syncPendingOperations(userId, role); };
    window.addEventListener('online', sync);
    window.addEventListener('bw-outbox-pending', sync);
    const visibility = () => { if (document.visibilityState === 'visible') sync(); };
    document.addEventListener('visibilitychange', visibility);
    const retry = window.setInterval(() => { if (document.visibilityState === 'visible') sync(); }, 30_000);
    sync();
    return () => { window.clearInterval(retry); window.removeEventListener('online', sync); window.removeEventListener('bw-outbox-pending', sync); document.removeEventListener('visibilitychange', visibility); };
  }, [userId, role]);
  return null;
}
