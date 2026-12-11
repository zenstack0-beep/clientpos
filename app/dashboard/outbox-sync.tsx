'use client';

import { useEffect, useState } from 'react';
import { syncPendingOperations } from '@/lib/offline/sync-client';
import { prepareUserSync } from '@/lib/offline/database';

export function OutboxSync({ userId, role }: { userId: string; role: string }) {
  const [deviceAccessMessage, setDeviceAccessMessage] = useState('');
  useEffect(() => {
    void prepareUserSync(userId, role).catch(() => undefined);
    const sync = () => { void syncPendingOperations(userId, role); };
    window.addEventListener('online', sync);
    window.addEventListener('bw-outbox-pending', sync);
    const visibility = () => { if (document.visibilityState === 'visible') sync(); };
    document.addEventListener('visibilitychange', visibility);
    const retry = window.setInterval(() => { if (document.visibilityState === 'visible') sync(); }, 30_000);
    const deviceAccess = (event: Event) => setDeviceAccessMessage((event as CustomEvent<string | null>).detail || '');
    window.addEventListener('bw-sync-device-access', deviceAccess);
    sync();
    return () => { window.clearInterval(retry); window.removeEventListener('online', sync); window.removeEventListener('bw-outbox-pending', sync); document.removeEventListener('visibilitychange', visibility); window.removeEventListener('bw-sync-device-access', deviceAccess); };
  }, [userId, role]);
  return deviceAccessMessage ? <p className="sync-device-access-notice" role="alert">{deviceAccessMessage}</p> : null;
}
