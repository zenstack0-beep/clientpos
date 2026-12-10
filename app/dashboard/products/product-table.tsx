'use client';

import { useCallback, useEffect, useState } from 'react';
import { decryptPayload } from '@/lib/offline/crypto';
import { getLocalDatabase, prepareUserSync } from '@/lib/offline/database';

export type ProductRow = {
  id: string;
  name: string;
  type: string;
  sku: string;
  barcode: string;
  category: string;
  retailPrice: string;
  cost?: string;
  unitId: string;
  active?: boolean;
};

export function ProductTable({ serverRows, showCost, units, userId, role }: {
  serverRows: ProductRow[];
  showCost: boolean;
  units: Array<{ id: string; name: string; precision: number }>;
  userId: string;
  role: string;
}) {
  const [rows, setRows] = useState(serverRows);

  const refresh = useCallback(async () => {
    try {
      await prepareUserSync(userId, role);
      const local = await getLocalDatabase().scopedEntities.where('[userId+collection]').equals([userId, 'products']).toArray();
      const combined = new Map(serverRows.map(row => [row.id, row]));
      for (const entity of local) {
        const row = await decryptPayload<Partial<ProductRow>>(entity.encryptedData);
        if (typeof row.id === 'string' && typeof row.name === 'string' && row.active !== false && !combined.has(row.id)) {
          combined.set(row.id, {
            id: row.id,
            name: row.name,
            type: row.type || 'equipment',
            sku: row.sku || '',
            barcode: row.barcode || '',
            category: row.category || '',
            retailPrice: row.retailPrice || '0.00',
            ...(showCost && row.cost ? { cost: row.cost } : {}),
            unitId: row.unitId || ''
          });
        }
      }
      setRows([...combined.values()].sort((a, b) => a.name.localeCompare(b.name)));
    } catch {
      setRows(serverRows);
    }
  }, [serverRows, showCost, userId, role]);

  useEffect(() => {
    const initialLoad = window.setTimeout(() => void refresh(), 0);
    window.addEventListener('bw-local-data-updated', refresh);
    return () => { window.clearTimeout(initialLoad); window.removeEventListener('bw-local-data-updated', refresh); };
  }, [refresh]);

  return <div className="table-wrap"><table><thead><tr><th>Product</th><th>SKU / Barcode</th><th>Category</th><th>Retail price</th>{showCost && <th>Cost</th>}<th>Unit</th></tr></thead><tbody>{rows.map(row => <tr key={row.id}><td><b>{row.name}</b><small>{row.type.replaceAll('_', ' ')}</small></td><td>{row.sku}<small>{row.barcode || 'No barcode'}</small></td><td>{row.category}</td><td>{row.retailPrice}</td>{showCost && <td>{row.cost || '—'}</td>}<td>{units.find(unit => unit.id === row.unitId)?.name || row.unitId}</td></tr>)}</tbody></table>{rows.length === 0 && <p className="table-empty">No products yet. Add the first catalogue item when you’re ready.</p>}</div>;
}
