'use client';

import { useEffect, useState } from 'react';
import { syncPendingOperations } from '@/lib/offline/sync-client';
import { prepareUserSync } from '@/lib/offline/database';
import { retryPendingOperationsNow } from '@/lib/offline/outbox';

export function OutboxSync({ userId, role, offlineMode = false }: { userId: string; role: string; offlineMode?: boolean }) {
  const [deviceAccessMessage, setDeviceAccessMessage] = useState('');
  useEffect(() => {
    void prepareUserSync(userId, role).catch(() => undefined);
    let reconnectTimer = 0;
    const sync = (forceRetry = false) => {
      if (!navigator.onLine) return;
      void (async () => {
        if (forceRetry) await retryPendingOperationsNow(userId);
        await syncPendingOperations(userId, role);
      })();
    };
    const reconnect = () => { window.clearTimeout(reconnectTimer); reconnectTimer = window.setTimeout(() => sync(true), 250); };
    const manualSync = () => sync(true);
    window.addEventListener('online', reconnect);
    window.addEventListener('bw-sync-now', manualSync);
    const pending = () => sync();
    window.addEventListener('bw-outbox-pending', pending);
    const visibility = () => { if (document.visibilityState === 'visible') sync(true); };
    document.addEventListener('visibilitychange', visibility);
    const retry = window.setInterval(() => { if (document.visibilityState === 'visible') sync(); }, 30_000);
    const deviceAccess = (event: Event) => setDeviceAccessMessage((event as CustomEvent<string | null>).detail || '');
    window.addEventListener('bw-sync-device-access', deviceAccess);
    const offlineNavigation = (event: MouseEvent) => {
      if (navigator.onLine || !(event.target instanceof Element)) return;
      const anchor = event.target.closest('a[href]');
      if (!anchor) return;
      const target = new URL(anchor.getAttribute('href') || '', window.location.href);
      if (target.origin === window.location.origin && target.pathname.startsWith('/dashboard')) {
        event.preventDefault();
        const localWorkspace = new URL('/offline', window.location.origin);
        localWorkspace.searchParams.set('from', target.pathname);
        window.location.replace(localWorkspace.href);
      }
    };
    if (!offlineMode) document.addEventListener('click', offlineNavigation, true);
    sync(true);
    return () => { window.clearTimeout(reconnectTimer); window.clearInterval(retry); window.removeEventListener('online', reconnect); window.removeEventListener('bw-sync-now', manualSync); window.removeEventListener('bw-outbox-pending', pending); document.removeEventListener('visibilitychange', visibility); document.removeEventListener('click', offlineNavigation, true); window.removeEventListener('bw-sync-device-access', deviceAccess); };
  }, [userId, role, offlineMode]);
  return deviceAccessMessage ? <p className="sync-device-access-notice" role="alert">{deviceAccessMessage}</p> : null;
}
