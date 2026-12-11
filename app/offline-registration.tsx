'use client';

import { useEffect } from 'react';

export function OfflineRegistration() {
  useEffect(() => {
    if (!('serviceWorker' in navigator)) return;
    const workers = navigator.serviceWorker;
    // A hidden tab or reconnect must not reload an in-progress sale.
    const registration = workers.register('/sw.js', { scope: '/', updateViaCache: 'none' });
    const refresh = () => {
      if (!navigator.onLine || document.visibilityState !== 'visible') return;
      void registration.then(async worker => {
        // Refresh the shell even when a deploy doesn't change the service worker file.
        await worker.update().catch(() => undefined);
        (await workers.ready).active?.postMessage({ type: 'REFRESH_OFFLINE_SHELL' });
      }).catch(() => undefined);
    };
    refresh();
    window.addEventListener('online', refresh);
    document.addEventListener('visibilitychange', refresh);
    workers.addEventListener('controllerchange', refresh);
    return () => {
      window.removeEventListener('online', refresh);
      document.removeEventListener('visibilitychange', refresh);
      workers.removeEventListener('controllerchange', refresh);
    };
  }, []);
  return null;
}
