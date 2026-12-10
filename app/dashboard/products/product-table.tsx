'use client';

import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { useRouter } from 'next/navigation';
import { decryptPayload } from '@/lib/offline/crypto';
import { getLocalDatabase, prepareUserSync } from '@/lib/offline/database';
import { commitOfflineOperation } from '@/lib/offline/outbox';
import { syncPendingOperations } from '@/lib/offline/sync-client';

export type ProductRow = {
  id: string; name: string; type: string; sku: string; barcode: string; category: string; description: string;
  retailPrice: string; wholesalePrice?: string; minimumStock: string; cost?: string; unitId: string; active: boolean; revision: number;
};
type ProductDraft = Omit<ProductRow, 'id' | 'cost' | 'revision' | 'unitId'> & { wholesalePrice: string };
type PriceHistory = { id: string; oldRetailPrice: string; newRetailPrice: string; oldWholesalePrice?: string | null; newWholesalePrice?: string | null; changedByName: string; occurredAt: string };
const draftFrom = (row: ProductRow): ProductDraft => ({
  name: row.name, type: row.type, sku: row.sku, barcode: row.barcode, category: row.category, description: row.description,
  retailPrice: row.retailPrice, wholesalePrice: row.wholesalePrice || '', minimumStock: row.minimumStock, active: row.active
});

export function ProductTable({ serverRows, showCost, units, categories, userId, role, canManage }: {
  serverRows: ProductRow[]; showCost: boolean; units: Array<{ id: string; name: string; precision: number }>;
  categories: string[]; userId: string; role: string; canManage: boolean;
}) {
  const router = useRouter();
  const [rows, setRows] = useState(serverRows), [showInactive, setShowInactive] = useState(false);
  const [selected, setSelected] = useState<ProductRow | null>(null), [draft, setDraft] = useState<ProductDraft | null>(null);
  const [priceHistory, setPriceHistory] = useState<PriceHistory[]>([]);
  const [error, setError] = useState(''), [notice, setNotice] = useState(''), [busy, setBusy] = useState(false);

  const refresh = useCallback(async () => {
    try {
      await prepareUserSync(userId, role);
      const local = await getLocalDatabase().scopedEntities.where('[userId+collection]').equals([userId, 'products']).toArray();
      const combined = new Map(serverRows.map(row => [row.id, row]));
      for (const entity of local) {
        const row = await decryptPayload<Partial<ProductRow>>(entity.encryptedData);
        if (typeof row.id === 'string' && typeof row.name === 'string' && (canManage || row.active !== false) && !combined.has(row.id)) {
          const localRow: ProductRow = {
            id: row.id, name: row.name, type: row.type || 'equipment', sku: row.sku || '', barcode: row.barcode || '', category: row.category || '',
            description: row.description || '', retailPrice: row.retailPrice || '0.00', ...(showCost && row.wholesalePrice ? { wholesalePrice: row.wholesalePrice } : {}),
            minimumStock: row.minimumStock || '0', ...(showCost && row.cost ? { cost: row.cost } : {}), unitId: row.unitId || '', active: row.active ?? true, revision: row.revision || 1
          };
          const remoteRow = combined.get(row.id);
          if (!remoteRow || entity.updatedAt === 0 || localRow.revision > remoteRow.revision) combined.set(row.id, localRow);
        }
      }
      setRows([...combined.values()].sort((a, b) => a.name.localeCompare(b.name)));
    } catch { setRows(serverRows); }
  }, [serverRows, showCost, userId, role, canManage]);

  useEffect(() => {
    const initialLoad = window.setTimeout(() => void refresh(), 0);
    window.addEventListener('bw-local-data-updated', refresh);
    return () => { window.clearTimeout(initialLoad); window.removeEventListener('bw-local-data-updated', refresh); };
  }, [refresh]);

  async function openEditor(row: ProductRow) {
    setSelected(row); setDraft(draftFrom(row)); setPriceHistory([]); setError(''); setNotice('');
    if (!navigator.onLine) { setNotice('Offline: editing saved product data. Price history will refresh after sync.'); return; }
    try {
      const response = await fetch(`/api/products/${row.id}`, { credentials: 'same-origin', cache: 'no-store' });
      const data = await response.json() as { product?: ProductRow; priceHistory?: PriceHistory[]; error?: string };
      if (!response.ok || !data.product) throw new Error(data.error || 'Product details could not be loaded.');
      setSelected(data.product); setDraft(draftFrom(data.product)); setPriceHistory(data.priceHistory || []);
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'Product details could not be loaded.'); }
  }

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!selected || !draft || busy) return;
    setBusy(true); setError(''); setNotice('');
    try {
      const operationId = crypto.randomUUID();
      const { wholesalePrice, ...editableFields } = draft;
      const visibleDraft = { ...editableFields, ...(showCost ? { wholesalePrice } : {}) };
      const currentValues: Record<string, unknown> = { ...selected, ...(showCost ? { wholesalePrice: selected.wholesalePrice || '' } : {}) };
      const changes: Record<string, unknown> = {};
      for (const [key, value] of Object.entries(visibleDraft)) {
        const next = key === 'wholesalePrice' && value === '' ? null : value;
        const current = key === 'wholesalePrice' && !currentValues[key] ? null : currentValues[key];
        if (String(next ?? '') !== String(current ?? '')) changes[key] = next;
      }
      if (Object.keys(changes).length === 0) throw new Error('There are no product changes to save.');
      const command = { eventId: operationId, expectedRevision: selected.revision, changes };
      const database = getLocalDatabase();
      const cached = await database.scopedEntities.get([userId, 'products', selected.id]);
      const base = cached ? await decryptPayload<Record<string, unknown>>(cached.encryptedData) : selected as unknown as Record<string, unknown>;
      const projection = { ...base, ...editableFields, id: selected.id, revision: selected.revision + 1, syncState: 'pending' } as Record<string, unknown>;
      if (showCost) {
        if (wholesalePrice) projection.wholesalePrice = wholesalePrice;
        else delete projection.wholesalePrice;
      }
      await commitOfflineOperation({
        operation: { operationId, createdByUserId: userId, schemaVersion: 1, kind: 'product.update', divisionId: 'aquarium-shop', payload: { recordId: selected.id, record: command } },
        projections: [{ collection: 'products', id: selected.id, divisionId: 'aquarium-shop', data: projection, serverRevision: cached?.serverRevision ?? selected.revision, updatedAt: 0 }]
      });
      window.dispatchEvent(new CustomEvent('bw-local-data-updated'));
      window.dispatchEvent(new CustomEvent('bw-outbox-pending'));
      if (navigator.onLine) await syncPendingOperations(userId, role);
      const pending = await database.outbox.get(operationId);
      if (pending?.status === 'conflict' || pending?.status === 'rejected') throw new Error(`Saved on this device, but sync needs attention: ${pending.lastError || 'review the product before retrying.'}`);
      const localRow: ProductRow = { ...selected, ...editableFields, ...(showCost ? { wholesalePrice: wholesalePrice || undefined } : {}), revision: selected.revision + 1 };
      setRows(current => current.map(row => row.id === localRow.id ? localRow : row));
      setSelected(localRow); setDraft(draftFrom(localRow));
      setNotice(pending ? 'Product change saved on this device and will sync when a connection is available.' : 'Product updated. Price changes are recorded in its history.');
      if (!pending && navigator.onLine) {
        const historyResponse = await fetch(`/api/products/${selected.id}`, { credentials: 'same-origin', cache: 'no-store' });
        if (historyResponse.ok) {
          const historyData = await historyResponse.json() as { product?: ProductRow; priceHistory?: PriceHistory[] };
          if (historyData.product) { setSelected(historyData.product); setDraft(draftFrom(historyData.product)); setRows(current => current.map(row => row.id === historyData.product!.id ? historyData.product! : row)); }
          setPriceHistory(historyData.priceHistory || []);
        }
      }
      if (!pending) router.refresh();
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'Product changes could not be saved.'); }
    finally { setBusy(false); }
  }

  const visibleRows = rows.filter(row => showInactive || row.active !== false);
  return <>
    {canManage && <div className="product-table-tools"><label><input type="checkbox" checked={showInactive} onChange={event => setShowInactive(event.target.checked)}/> Show inactive products</label><span>{visibleRows.length} products</span></div>}
    {selected && draft && canManage && <section className="form-panel product-edit-panel"><div className="form-panel-head"><div><h3>Edit {selected.name}</h3><p>Cost and stock unit stay controlled by purchasing and inventory records.</p></div><button type="button" className="text-button" onClick={() => { setSelected(null); setDraft(null); setError(''); setNotice(''); }}>Close</button></div>
      <form className="entity-form" onSubmit={save}>
        <label>Product name<input required maxLength={120} value={draft.name} onChange={event => setDraft(current => current && ({ ...current, name: event.target.value }))}/></label>
        <label>SKU<input required maxLength={80} value={draft.sku} onChange={event => setDraft(current => current && ({ ...current, sku: event.target.value }))}/></label>
        <label>Barcode<input maxLength={80} value={draft.barcode} onChange={event => setDraft(current => current && ({ ...current, barcode: event.target.value }))}/></label>
        <label>Category<select value={draft.category} onChange={event => setDraft(current => current && ({ ...current, category: event.target.value }))}>{categories.map(category => <option key={category}>{category}</option>)}</select></label>
        <label>Product type<select value={draft.type} onChange={event => setDraft(current => current && ({ ...current, type: event.target.value }))}><option value="live_fish">Live fish</option><option value="equipment">Aquarium equipment</option><option value="accessory">Accessory</option><option value="food">Fish food</option><option value="medicine">Medicine</option><option value="consumable">Consumable</option><option value="service">Service item</option><option value="non_stock">Non-stock item</option></select></label>
        <label>Retail price<input type="number" min="0" step="0.01" required value={draft.retailPrice} onChange={event => setDraft(current => current && ({ ...current, retailPrice: event.target.value }))}/></label>
        {showCost && <label>Wholesale price<input type="number" min="0" step="0.01" value={draft.wholesalePrice} onChange={event => setDraft(current => current && ({ ...current, wholesalePrice: event.target.value }))}/></label>}
        <label>Minimum stock<input type="number" min="0" step={Math.pow(10, -(units.find(unit => unit.id === selected.unitId)?.precision ?? 3))} required value={draft.minimumStock} onChange={event => setDraft(current => current && ({ ...current, minimumStock: event.target.value }))}/></label>
        <label className="checkbox-row"><input type="checkbox" checked={draft.active} onChange={event => setDraft(current => current && ({ ...current, active: event.target.checked }))}/> Active in catalogue</label>
        <label className="full-field">Description<textarea rows={2} maxLength={1000} value={draft.description} onChange={event => setDraft(current => current && ({ ...current, description: event.target.value }))}/></label>
        {error && <p className="form-error full-field" role="alert">{error}</p>}{notice && <p className="sync-notice full-field" role="status">{notice}</p>}
        <button className="primary-link form-submit full-field" disabled={busy}>{busy ? 'Saving…' : 'Save product changes'}</button>
      </form>
      <div className="product-price-history"><h4>Price history</h4>{priceHistory.length ? <ul>{priceHistory.map(item => <li key={item.id}><span>{new Date(item.occurredAt).toLocaleString('en-LK')} · {item.changedByName}</span><b>Retail {item.oldRetailPrice} → {item.newRetailPrice}{showCost && item.oldWholesalePrice !== item.newWholesalePrice ? ` · Wholesale ${item.oldWholesalePrice || '—'} → ${item.newWholesalePrice || '—'}` : ''}</b></li>)}</ul> : <p>No price changes recorded yet.</p>}</div>
    </section>}
    <div className="table-wrap"><table><thead><tr><th>Product</th><th>SKU / Barcode</th><th>Category</th><th>Retail price</th>{showCost && <th>Cost</th>}<th>Unit</th>{canManage && <th>State / actions</th>}</tr></thead><tbody>{visibleRows.map(row => <tr key={row.id}><td><b>{row.name}</b><small>{row.type.replaceAll('_', ' ')}</small></td><td>{row.sku}<small>{row.barcode || 'No barcode'}</small></td><td>{row.category}</td><td>{row.retailPrice}</td>{showCost && <td>{row.cost || '—'}</td>}<td>{units.find(unit => unit.id === row.unitId)?.name || row.unitId}</td>{canManage && <td><span>{row.active ? 'Active' : 'Inactive'}</span><button type="button" className="text-button" onClick={() => void openEditor(row)}>Edit</button></td>}</tr>)}</tbody></table>{visibleRows.length === 0 && <p className="table-empty">No products match this view.</p>}</div>
  </>;
}
