'use client';

import { useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { getLocalDatabase, type PendingOperation } from '@/lib/offline/database';

type PendingInvoice = Pick<PendingOperation, 'operationId' | 'createdAt' | 'status' | 'lastError'>;

export function PendingShopInvoices({ userId }: { userId: string }) {
  const router = useRouter();
  const [invoices, setInvoices] = useState<PendingInvoice[]>([]);
  const previous = useRef(new Set<string>());
  useEffect(() => {
    let active = true, request = 0;
    previous.current = new Set();
    async function refresh() {
      const seq = ++request;
      try {
        const pending = await getLocalDatabase().outbox.where('createdByUserId').equals(userId)
          .filter(row => row.kind === 'sale.create' && row.divisionId === 'aquarium-shop').toArray();
        if (!active || seq !== request) return;
        const current = new Set(pending.map(row => row.operationId));
        const mayHavePosted = [...previous.current].some(id => !current.has(id));
        previous.current = current;
        setInvoices(pending.map(({ operationId, createdAt, status, lastError }) => ({ operationId, createdAt, status, lastError })).sort((a, b) => b.createdAt - a.createdAt));
        if (mayHavePosted && navigator.onLine) router.refresh();
      } catch { if (active && seq === request) setInvoices([]); }
    }
    const listener = () => void refresh();
    listener();
    window.addEventListener('bw-local-data-updated', listener);
    window.addEventListener('bw-outbox-pending', listener);
    window.addEventListener('online', listener);
    return () => {
      active = false;
      window.removeEventListener('bw-local-data-updated', listener);
      window.removeEventListener('bw-outbox-pending', listener);
      window.removeEventListener('online', listener);
    };
  }, [userId, router]);

  if (!invoices.length) return null;
  return <section className="form-panel" aria-label="POS bills on this device">
    <div className="form-panel-head"><div>
      <h2>POS bills on this device</h2>
      <p>These bills have not posted to Sales &amp; Returns yet and do not count in the totals below. Don’t enter them again.</p>
    </div></div>
    <ul>{invoices.map(row => <li key={row.operationId}>
      {new Date(row.createdAt).toLocaleString('en-LK', { timeZone: 'Asia/Colombo', dateStyle: 'medium', timeStyle: 'short' })}
      {' · '}<strong>{row.status === 'conflict' || row.status === 'rejected' ? 'Needs sync review' : row.status === 'syncing' ? 'Syncing' : 'Waiting to sync'}</strong>
      {' · '}<small>Reference {row.operationId.slice(0, 8)}</small>
      {row.lastError && <div>{row.lastError}</div>}
    </li>)}</ul>
  </section>;
}
