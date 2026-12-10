'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { decryptPayload } from '@/lib/offline/crypto';
import { getLocalDatabase, prepareUserSync } from '@/lib/offline/database';

export type PurchaseRow = { id: string; purchaseNumber: string; supplierInvoiceNumber: string; supplierName: string; division: string; totalAmount: string; paidAmount: string; dueAmount: string; occurredAt: string; status: string };

export function PurchaseTable({ serverRows, userId, role }: { serverRows: PurchaseRow[]; userId: string; role: string }) {
  const [rows, setRows] = useState(serverRows);
  const refresh = useCallback(async () => {
    try {
      await prepareUserSync(userId, role);
      const local = await getLocalDatabase().scopedEntities.where('[userId+collection]').equals([userId, 'purchases']).toArray();
      const combined = new Map(serverRows.map(row => [row.id, row]));
      for (const entity of local) {
        const row = await decryptPayload<Partial<PurchaseRow>>(entity.encryptedData);
        if (typeof row.id === 'string' && !combined.has(row.id)) combined.set(row.id, {
          id: row.id, purchaseNumber: row.purchaseNumber || 'Pending sync', supplierInvoiceNumber: row.supplierInvoiceNumber || '',
          supplierName: row.supplierName || '', division: row.division || '', totalAmount: row.totalAmount || '—', paidAmount: row.paidAmount || '—',
          dueAmount: row.dueAmount || '—', occurredAt: row.occurredAt || '', status: row.status || 'pending-sync'
        });
      }
      setRows([...combined.values()].sort((a, b) => b.occurredAt.localeCompare(a.occurredAt)));
    } catch { setRows(serverRows); }
  }, [serverRows, userId, role]);
  useEffect(() => {
    const timer = window.setTimeout(() => void refresh(), 0);
    window.addEventListener('bw-local-data-updated', refresh);
    return () => { window.clearTimeout(timer); window.removeEventListener('bw-local-data-updated', refresh); };
  }, [refresh]);
  return <div className="table-wrap"><table><thead><tr><th>Purchase</th><th>Supplier invoice</th><th>Supplier</th><th>Division</th><th>Total</th><th>Paid</th><th>Balance / status</th></tr></thead><tbody>{rows.map(row => <tr key={row.id}><td><b>{row.status === 'pending-sync' ? row.purchaseNumber : <Link href={`/dashboard/purchases/${row.id}`}>{row.purchaseNumber}</Link>}</b><small>{row.occurredAt ? new Date(row.occurredAt).toLocaleDateString('en-LK') : ''}</small></td><td>{row.supplierInvoiceNumber || '—'}</td><td>{row.supplierName || '—'}</td><td>{row.division || '—'}</td><td>{row.totalAmount}</td><td>{row.paidAmount}</td><td>{row.status === 'pending-sync' ? 'Pending synchronization' : row.dueAmount}</td></tr>)}</tbody></table>{rows.length === 0 && <p className="table-empty">No purchases received yet.</p>}</div>;
}
