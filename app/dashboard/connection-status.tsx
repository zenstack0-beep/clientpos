'use client';

import { useEffect, useState } from 'react';
import { Wifi, WifiOff } from 'lucide-react';

export function ConnectionStatus() {
  const [online, setOnline] = useState(true);

  useEffect(() => {
    const update = () => setOnline(navigator.onLine);
    update();
    window.addEventListener('online', update);
    window.addEventListener('offline', update);
    return () => {
      window.removeEventListener('online', update);
      window.removeEventListener('offline', update);
    };
  }, []);

  const Icon = online ? Wifi : WifiOff;
  return <span className={`erp-connection${online ? ' is-online' : ' is-offline'}`} role="status" aria-live="polite">
    <Icon size={14} aria-hidden="true" />{online ? 'Online' : 'Offline'}
  </span>;
}
