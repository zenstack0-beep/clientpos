'use client';

import recordTable from '../responsive-record-table.module.css';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import styles from './purchase-layout.module.css';
import { decryptPayload } from '@/lib/offline/crypto';
import { getLocalDatabase, prepareUserSync } from '@/lib/offline/database';

export type PurchaseRow = { id: string; purchaseNumber: string; supplierInvoiceNumber: string; supplierName: string; division: string; divisionId: string; locationId: string; totalAmount: string; paidAmount: string; dueAmount: string; occurredAt: string; status: string };

type Filters = { from: string; to: string; divisionId: string; locationId: string };

function businessDate(value: string) {
  if (!value) return '';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  const parts = new Intl.DateTimeFormat('en', { timeZone: 'Asia/Colombo', year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(date);
  const values = Object.fromEntries(parts.map(part => [part.type, part.value]));
  return `${values.year}-${values.month}-${values.day}`;
}

export function PurchaseTable({ serverRows, userId, role, filters, includePending = true }: { serverRows: PurchaseRow[]; userId: string; role: string; filters: Filters; includePending?: boolean }) {
  const [rows, setRows] = useState(serverRows);
  const refresh = useCallback(async () => {
    try {
      if (!includePending) { setRows(serverRows); return; }
      await prepareUserSync(userId, role);
      const database = getLocalDatabase();
      const local = await database.scopedEntities.where('[userId+collection]').equals([userId, 'purchases']).toArray();
      const combined = new Map(serverRows.map(row => [row.id, row]));
      for (const entity of local) {
        if (entity.updatedAt !== 0 && entity.serverRevision !== 0) continue;
        const row = await decryptPayload<Partial<PurchaseRow>>(entity.encryptedData);
        if (typeof row.id !== 'string' || combined.has(row.id)) continue;
        let locationId = row.locationId || '';
        if (!locationId && filters.locationId) {
          // Older local receipt projections omitted the receiving location, but
          // it is still present in this cashier's unsent encrypted operation.
          const queued = await database.outbox.get(row.id);
          if (queued?.kind === 'purchase.create' && queued.createdByUserId === userId) {
            const { record } = await decryptPayload<{ record?: { locationId?: unknown } }>(queued.encryptedPayload);
            if (typeof record?.locationId === 'string') locationId = record.locationId;
          }
        }
        combined.set(row.id, {
          id: row.id, purchaseNumber: row.purchaseNumber || 'Pending sync', supplierInvoiceNumber: row.supplierInvoiceNumber || '',
          supplierName: row.supplierName || '', division: row.division || '', divisionId: row.divisionId || '', locationId, totalAmount: row.totalAmount || '—', paidAmount: row.paidAmount || '—',
          dueAmount: row.dueAmount || '—', occurredAt: row.occurredAt || '', status: row.status || 'pending-sync'
        });
      }
      const filtered = [...combined.values()].filter(row => {
        const date = businessDate(row.occurredAt);
        return (!filters.from || (date && date >= filters.from)) && (!filters.to || (date && date <= filters.to)) && (!filters.divisionId || row.divisionId === filters.divisionId) && (!filters.locationId || row.locationId === filters.locationId);
      });
      setRows(filtered.sort((a, b) => b.occurredAt.localeCompare(a.occurredAt)));
    } catch { setRows(serverRows); }
  }, [filters, includePending, serverRows, userId, role]);
  useEffect(() => {
    const timer = window.setTimeout(() => void refresh(), 0);
    window.addEventListener('bw-local-data-updated', refresh);
    return () => { window.clearTimeout(timer); window.removeEventListener('bw-local-data-updated', refresh); };
  }, [refresh]);
  return <div className={`table-wrap ${recordTable.adaptive}`}><table role="table">
    <thead role="rowgroup"><tr role="row"><th role="columnheader">No.</th><th role="columnheader">Date</th><th role="columnheader">Supplier</th><th role="columnheader">Invoice</th><th role="columnheader" className={styles.numeric}>Total</th><th role="columnheader" className={styles.numeric}>Paid</th><th role="columnheader">Balance / status</th><th role="columnheader">Action</th></tr></thead>
    <tbody role="rowgroup">{rows.map(row => <tr role="row" key={row.id}>
      <td role="cell" data-card-main data-label="Purchase"><b>{row.purchaseNumber}</b>{row.status === 'void' && <small className={styles.voided}>VOID</small>}</td>
      <td role="cell" data-label="Date" className={styles.date}>{row.occurredAt ? new Date(row.occurredAt).toLocaleDateString('en-LK', { timeZone: 'Asia/Colombo' }) : '—'}</td>
      <td role="cell" data-label="Supplier">{row.supplierName || '—'}{row.division && <small>{row.division}</small>}</td><td role="cell" data-label="Supplier invoice">{row.supplierInvoiceNumber || '—'}</td>
      <td role="cell" data-label="Total" className={styles.numeric}>{row.totalAmount === '—' ? '—' : 'LKR ' + row.totalAmount}</td>
      <td role="cell" data-label="Paid" className={styles.numeric}>{row.paidAmount === '—' ? '—' : 'LKR ' + row.paidAmount}</td>
      <td role="cell" data-label="Balance / status">{row.status === 'pending-sync' ? 'Pending synchronization' : row.status === 'void' ? 'Voided' : 'LKR ' + row.dueAmount}</td>
      <td role="cell" data-card-actions>{row.status !== 'pending-sync' && <Link className="outline-button" href={`/dashboard/purchases/${encodeURIComponent(row.id)}`} aria-label={`View purchase ${row.purchaseNumber}`}>View</Link>}</td>
    </tr>)}</tbody>
  </table>{rows.length === 0 && <p className="table-empty">No purchases received yet.</p>}</div>;
}
