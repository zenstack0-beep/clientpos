'use client';

import recordTable from '../responsive-record-table.module.css';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { CustomerEdit } from './customer-edit';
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
  revision?: number;
};

export function CustomerTable({ serverRows, canViewStatements = false, canEdit = false, userId, role, includePending = true }: { serverRows: CustomerRow[]; canViewStatements?: boolean; canEdit?: boolean; userId: string; role: string; includePending?: boolean }) {
  const [rows, setRows] = useState(serverRows);
  const [editingId, setEditingId] = useState<string>();
  const editing = serverRows.find(row => row.id === editingId);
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

  return <>{editing && <CustomerEdit key={`${editing.id}:${editing.revision}`} customer={editing} onClose={() => setEditingId(undefined)}/>}<div className={`table-wrap ${recordTable.adaptive}`}><table role="table"><thead role="rowgroup"><tr role="row"><th role="columnheader">Customer</th><th role="columnheader">Phone</th><th role="columnheader">Email</th><th role="columnheader">Account type</th><th role="columnheader">Credit limit</th>{canEdit && <th role="columnheader">Actions</th>}</tr></thead><tbody role="rowgroup">{rows.map(row => <tr role="row" key={row.id}><td role="cell" data-card-main data-label="Customer"><b>{canViewStatements && serverIds.has(row.id) ? <Link className="table-link" href={`/dashboard/customers/${row.id}`}>{row.name}</Link> : row.name}</b><small>{row.address}</small></td><td role="cell" data-label="Phone">{row.phone || '—'}</td><td role="cell" data-label="Email" data-card-wide>{row.email || '—'}</td><td role="cell" data-label="Account type">{row.type}</td><td role="cell" data-label="Credit limit">{row.creditLimit}</td>{canEdit && <td role="cell" data-label="Actions">{serverIds.has(row.id) ? <button className="outline-button" type="button" aria-label={`Edit ${row.name}`} onClick={() => setEditingId(row.id)}>Edit</button> : 'Pending sync'}</td>}</tr>)}</tbody></table>{rows.length === 0 && <p className="table-empty">No customer accounts to show.</p>}</div></>;
}
