'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { decryptPayload } from '@/lib/offline/crypto';
import { getLocalDatabase, prepareUserSync } from '@/lib/offline/database';

export type CustomerRow = {
  id: string;
  name: string;
  phone: string;
  email: string;
  type: string;
  creditLimit: string;
  address: string;
  active?: boolean;
};

export function CustomerTable({ serverRows, canViewStatements = false, userId, role, includePending = true }: { serverRows: CustomerRow[]; canViewStatements?: boolean; userId: string; role: string; includePending?: boolean }) {
  const [rows, setRows] = useState(serverRows);
  const serverIds = new Set(serverRows.map(row => row.id));

  const refresh = useCallback(async () => {
    try {
      if (!includePending) { setRows(serverRows); return; }
      await prepareUserSync(userId, role);
      const local = await getLocalDatabase().scopedEntities.where('[userId+collection]').equals([userId, 'customers']).toArray();
      const combined = new Map(serverRows.map(row => [row.id, row]));
      for (const entity of local) {
        if (entity.updatedAt !== 0 && entity.serverRevision !== 0) continue;
        const row = await decryptPayload<Partial<CustomerRow>>(entity.encryptedData);
        if (typeof row.id === 'string' && typeof row.name === 'string' && row.active !== false && !combined.has(row.id)) {
          combined.set(row.id, {
            id: row.id,
            name: row.name,
            phone: row.phone || '',
            email: row.email || '',
            type: row.type || 'retail',
            creditLimit: row.creditLimit || '0.00',
            address: row.address || ''
          });
        }
      }
      setRows([...combined.values()].sort((a, b) => a.name.localeCompare(b.name)));
    } catch {
      // Server-rendered records remain visible if local browser storage is unavailable.
      setRows(serverRows);
    }
  }, [includePending, serverRows, userId, role]);

  useEffect(() => {
    const initialLoad = window.setTimeout(() => void refresh(), 0);
    window.addEventListener('bw-local-data-updated', refresh);
    return () => { window.clearTimeout(initialLoad); window.removeEventListener('bw-local-data-updated', refresh); };
  }, [refresh]);

  return <div className="table-wrap"><table><thead><tr><th>Customer</th><th>Phone</th><th>Email</th><th>Account type</th><th>Credit limit</th></tr></thead><tbody>{rows.map(row => <tr key={row.id}><td><b>{canViewStatements && serverIds.has(row.id) ? <Link className="table-link" href={`/dashboard/customers/${row.id}`}>{row.name}</Link> : row.name}</b><small>{row.address}</small></td><td>{row.phone || '—'}</td><td>{row.email || '—'}</td><td>{row.type}</td><td>{row.creditLimit}</td></tr>)}</tbody></table>{rows.length === 0 && <p className="table-empty">No customer accounts yet.</p>}</div>;
}
