'use client';

import { useEffect } from 'react';
import { syncPendingOperations } from '@/lib/offline/sync-client';

export function OutboxSync() {
  useEffect(() => {
    const sync = () => { if (navigator.onLine) void syncPendingOperations(); };
    window.addEventListener('online', sync);
    window.addEventListener('bw-outbox-pending', sync);
    sync();
    return () => { window.removeEventListener('online', sync); window.removeEventListener('bw-outbox-pending', sync); };
  }, []);
  return null;
}
