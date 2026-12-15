'use client';

import catalogStyles from './catalog-manager.module.css';

import recordTable from '../responsive-record-table.module.css';

import Link from 'next/link';

import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { useRouter } from 'next/navigation';
import { decryptPayload } from '@/lib/offline/crypto';
import { getLocalDatabase, prepareUserSync } from '@/lib/offline/database';
import { commitOfflineOperation } from '@/lib/offline/outbox';
import { syncPendingOperations } from '@/lib/offline/sync-client';
import { buildProductDuplicateInput, type ProductDuplicateDraft } from '@/lib/catalog/duplicate-product';
import { canEncodeCode128B } from '@/lib/catalog/code128';
import { buildProductCsv } from '@/lib/catalog/product-csv';
import { BarcodePrintSheet } from './barcode-print-sheet';
import labelStyles from './barcode-label-tools.module.css';

export type ProductRow = {
  id: string; name: string; type: string; sku: string; barcode: string; category: string; description: string; brand: string; supplierId?: string; supplierName?: string;
  retailPrice: string; wholesalePrice?: string; minimumStock: string; cost?: string; unitId: string; trackStock: boolean; active: boolean; revision: number;
};
type ProductDraft = { name: string; type: string; sku: string; barcode: string; category: string; description: string; brand: string; supplierId: string; retailPrice: string; wholesalePrice: string; minimumStock: string; active: boolean };
type DuplicateDraft = ProductDuplicateDraft;
type SupplierOption = { id: string; name: string };
type PriceHistory = { id: string; oldRetailPrice: string; newRetailPrice: string; oldWholesalePrice?: string | null; newWholesalePrice?: string | null; changedByName: string; occurredAt: string };
const draftFrom = (row: ProductRow): ProductDraft => ({
  name: row.name, type: row.type, sku: row.sku, barcode: row.barcode, category: row.category, description: row.description, brand: row.brand,
  supplierId: row.supplierId || '', retailPrice: row.retailPrice, wholesalePrice: row.wholesalePrice || '', minimumStock: row.minimumStock, active: row.active
});

export function ProductTable({ brands, productTypes, serverRows, showCost, units, categories, suppliers, userId, role, canManage, includePending = true, serverShowInactive }: {
  serverRows: ProductRow[]; showCost: boolean; units: Array<{ id: string; name: string; precision: number }>;
  brands: string[]; productTypes: import('@/lib/catalog/product-types').ProductTypeOption[]; categories: string[]; suppliers: SupplierOption[]; userId: string; role: string; canManage: boolean; includePending?: boolean; serverShowInactive?: boolean;
}) {
  const router = useRouter();
  const [rows, setRows] = useState(serverRows), [localShowInactive, setShowInactive] = useState(false);
  const activeTypes = productTypes.filter(type => !type.inactive);
  const showInactive = serverShowInactive ?? localShowInactive;
  const [selected, setSelected] = useState<ProductRow | null>(null), [draft, setDraft] = useState<ProductDraft | null>(null);
  const [duplicateSource, setDuplicateSource] = useState<ProductRow | null>(null), [duplicateDraft, setDuplicateDraft] = useState<DuplicateDraft | null>(null);
  const [priceHistory, setPriceHistory] = useState<PriceHistory[]>([]);
  const [selectedLabelIds, setSelectedLabelIds] = useState<Set<string>>(() => new Set());
  const [labelCopies, setLabelCopies] = useState(1);
  const [error, setError] = useState(''), [notice, setNotice] = useState(''), [busy, setBusy] = useState(false);

  const refresh = useCallback(async () => {
    try {
      await prepareUserSync(userId, role);
      const local = await getLocalDatabase().scopedEntities.where('[userId+collection]').equals([userId, 'products']).toArray();
      const combined = new Map(serverRows.map(row => [row.id, row]));
      for (const entity of local) {
        if (serverShowInactive !== undefined && entity.updatedAt !== 0 && entity.serverRevision !== 0) continue;
        const row = await decryptPayload<Partial<ProductRow>>(entity.encryptedData);
        if (!includePending && (!row.id || !combined.has(row.id))) continue;
        if (typeof row.id === 'string' && typeof row.name === 'string' && (canManage || row.active !== false) && (!combined.has(row.id) || entity.updatedAt === 0)) {
          const localRow: ProductRow = {
            id: row.id, name: row.name, type: row.type || 'equipment', sku: row.sku || '', barcode: row.barcode || '', category: row.category || '',
            description: row.description || '', brand: row.brand || '', ...(row.supplierId ? { supplierId: row.supplierId, supplierName: row.supplierName || '' } : {}), retailPrice: row.retailPrice || '0.00', ...(showCost && row.wholesalePrice ? { wholesalePrice: row.wholesalePrice } : {}),
            minimumStock: row.minimumStock || '0', ...(showCost && row.cost ? { cost: row.cost } : {}), unitId: row.unitId || '', trackStock: row.trackStock !== false, active: row.active ?? true, revision: row.revision || 1
          };
          const remoteRow = combined.get(row.id);
          if (!remoteRow || entity.updatedAt === 0 || localRow.revision > remoteRow.revision) combined.set(row.id, localRow);
        }
      }
      setRows([...combined.values()].sort((a, b) => a.name.localeCompare(b.name)));
    } catch { setRows(serverRows); }
  }, [serverRows, showCost, userId, role, canManage, includePending, serverShowInactive]);

  useEffect(() => {
    const initialLoad = window.setTimeout(() => void refresh(), 0);
    window.addEventListener('bw-local-data-updated', refresh);
    return () => { window.clearTimeout(initialLoad); window.removeEventListener('bw-local-data-updated', refresh); };
  }, [refresh]);

  async function openEditor(row: ProductRow) {
    setDuplicateSource(null); setDuplicateDraft(null);
    setSelected(row); setDraft(draftFrom(row)); setPriceHistory([]); setError(''); setNotice('');
    if (!navigator.onLine) { setNotice('Offline: editing saved product data. Price history will refresh after sync.'); return; }
    try {
      const response = await fetch(`/api/products/${row.id}`, { credentials: 'same-origin', cache: 'no-store' });
      const data = await response.json() as { product?: ProductRow; priceHistory?: PriceHistory[]; error?: string };
      if (!response.ok || !data.product) throw new Error(data.error || 'Product details could not be loaded.');
      setSelected(data.product); setDraft(draftFrom(data.product)); setPriceHistory(data.priceHistory || []);
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'Product details could not be loaded.'); }
  }

  function openDuplicate(row: ProductRow) {
    setSelected(null); setDraft(null); setDuplicateSource(row); setPriceHistory([]); setError(''); setNotice('');
    setDuplicateDraft({
      name: `${row.name.slice(0, 114)} copy`, sku: '', barcode: '', description: row.description,
      brand: brands.includes(row.brand) ? row.brand : '', supplierId: suppliers.some(supplier => supplier.id === row.supplierId) ? row.supplierId : '',
      category: categories.includes(row.category) ? row.category : categories[0] || '', type: activeTypes.some(type => type.id === row.type) ? row.type : activeTypes[0]?.id || '',
      unitId: units.some(unit => unit.id === row.unitId) ? row.unitId : units[0]?.id || '',
      cost: showCost ? row.cost || '0.00' : '0.00', retailPrice: row.retailPrice, wholesalePrice: showCost ? row.wholesalePrice || '' : undefined,
      minimumStock: row.minimumStock, trackStock: row.trackStock
    });
  }

  async function saveDuplicate(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!duplicateDraft || !duplicateSource || busy) return;
    setBusy(true); setError(''); setNotice('');
    try {
      const record = buildProductDuplicateInput({ ...duplicateDraft, ...(showCost ? {} : { cost: '0.00', wholesalePrice: undefined }) });
      const recordId = crypto.randomUUID(), operationId = crypto.randomUUID();
      const duplicateSupplier = suppliers.find(supplier => supplier.id === record.supplierId);
      const database = getLocalDatabase();
      await commitOfflineOperation({
        operation: { operationId, createdByUserId: userId, schemaVersion: 1, kind: 'product.upsert', divisionId: 'aquarium-shop', payload: { recordId, record } },
        projections: [{ collection: 'products', id: recordId, divisionId: 'aquarium-shop', data: { id: recordId, ...record, ...(duplicateSupplier ? { supplierName: duplicateSupplier.name } : {}), active: true, revision: 1, syncState: 'pending' }, serverRevision: 0, updatedAt: 0 }]
      });
      window.dispatchEvent(new CustomEvent('bw-local-data-updated'));
      window.dispatchEvent(new CustomEvent('bw-outbox-pending'));
      if (navigator.onLine) await syncPendingOperations(userId, role);
      const pending = await database.outbox.get(operationId);
      if (pending?.status === 'conflict' || pending?.status === 'rejected') throw new Error(`Saved on this device, but sync needs attention: ${pending.lastError || 'review the new product before retrying.'}`);
      const newRow: ProductRow = {
        id: recordId, name: record.name, sku: record.sku, barcode: record.barcode || '', description: record.description || '', category: record.category,
        brand: record.brand || '', ...(record.supplierId ? { supplierId: record.supplierId, supplierName: suppliers.find(supplier => supplier.id === record.supplierId)?.name || '' } : {}),
        type: record.type, unitId: record.unitId, trackStock: record.trackStock, active: true, revision: 1, retailPrice: record.retailPrice,
        minimumStock: record.minimumStock, ...(showCost ? { cost: record.cost, ...(record.wholesalePrice ? { wholesalePrice: record.wholesalePrice } : {}) } : {})
      };
      setRows(current => [...current.filter(row => row.id !== recordId), newRow].sort((a, b) => a.name.localeCompare(b.name)));
      setDuplicateSource(null); setDuplicateDraft(null);
      setNotice(pending ? 'Product copy saved on this device and will sync when a connection is available.' : 'Product copied. It starts with no stock or movement history.');
      if (!pending) router.refresh();
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'Product could not be copied.'); }
    finally { setBusy(false); }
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
        const next = (key === 'wholesalePrice' || key === 'supplierId') && value === '' ? null : value;
        const current = (key === 'wholesalePrice' || key === 'supplierId') && !currentValues[key] ? null : currentValues[key];
        if (String(next ?? '') !== String(current ?? '')) changes[key] = next;
      }
      if (Object.keys(changes).length === 0) throw new Error('There are no product changes to save.');
      const command = { eventId: operationId, expectedRevision: selected.revision, changes };
      const database = getLocalDatabase();
      const cached = await database.scopedEntities.get([userId, 'products', selected.id]);
      const base = cached ? await decryptPayload<Record<string, unknown>>(cached.encryptedData) : selected as unknown as Record<string, unknown>;
      const projection = { ...base, ...editableFields, id: selected.id, revision: selected.revision + 1, syncState: 'pending' } as Record<string, unknown>;
      const selectedSupplier = suppliers.find(supplier => supplier.id === draft.supplierId);
      if (draft.supplierId) projection.supplierName = selectedSupplier?.name || selected.supplierName || '';
      else { delete projection.supplierId; delete projection.supplierName; }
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
      const localRow: ProductRow = { ...selected, ...editableFields, ...(draft.supplierId ? { supplierName: selectedSupplier?.name || selected.supplierName || '' } : { supplierId: undefined, supplierName: undefined }), ...(showCost ? { wholesalePrice: wholesalePrice || undefined } : {}), revision: selected.revision + 1 };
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
  const labelableRows = visibleRows.filter(row => row.active && canEncodeCode128B(row.barcode || row.sku));
  const selectedLabelRows = labelableRows.filter(row => selectedLabelIds.has(row.id));
  function exportVisibleProducts() {
    const csv = buildProductCsv(visibleRows.map(row => ({
      id: row.id, name: row.name, sku: row.sku, barcode: row.barcode, brand: row.brand, category: row.category,
      type: row.type, unit: units.find(unit => unit.id === row.unitId)?.name || row.unitId, retailPrice: row.retailPrice,
      ...(showCost ? { wholesalePrice: row.wholesalePrice, cost: row.cost } : {}),
      minimumStock: row.minimumStock, trackStock: row.trackStock, active: row.active
    })), showCost);
    const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
    const link = document.createElement('a');
    link.href = url;
    link.download = `blue-water-products-${new Date().toISOString().slice(0, 10)}.csv`;
    document.body.append(link); link.click(); link.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
  return <>
    <div className="product-table-tools">{canManage && (serverShowInactive === undefined
      ? <label><input type="checkbox" checked={showInactive} onChange={event => setShowInactive(event.target.checked)}/> Show inactive products</label>
      : <Link className="outline-button" href={showInactive ? '/dashboard/products' : '/dashboard/products?inactive=1'}>{showInactive ? 'Show active products only' : 'Show inactive products'}</Link>)}<span>{visibleRows.length} products</span><button type="button" className="outline-button" onClick={exportVisibleProducts}>Export visible CSV</button>
      {/* eslint-disable-next-line @next/next/no-html-link-for-pages -- Native anchors are required to download route-handler CSV responses. */}
      <a className="outline-button" href="/api/products/export">Export all cloud products</a>
    </div>
    {canManage && <div className={labelStyles.toolbar}>
      <div className={labelStyles.details}><b>Barcode labels</b><small>Use the product barcode, or its SKU when no barcode is saved. Codes must be up to 24 printable ASCII characters.</small></div>
      <label className={labelStyles.copies}>Copies per product<input type="number" min="1" max="50" step="1" value={labelCopies} onChange={event => setLabelCopies(Math.max(1, Math.min(50, Number(event.target.value) || 1)))}/></label>
      <button type="button" className={`outline-button ${labelStyles.button}`} disabled={!selectedLabelRows.length} onClick={() => window.print()}>Print {selectedLabelRows.length ? `${selectedLabelRows.length} selected` : 'selected'} products</button>
      <small className={labelStyles.count}>{labelableRows.length} active products can be labelled. Select products in the table. Print on A4 at 100% scale, then cut along the dashed borders.</small>
    </div>}
    {notice && !selected && !duplicateSource && <p className="sync-notice" role="status">{notice}</p>}
    {duplicateSource && duplicateDraft && canManage && <section className="form-panel product-edit-panel"><div className="form-panel-head"><div><h3>Duplicate {duplicateSource.name}</h3><p>SKU and barcode are optional. The copy starts without stock or movement history.</p></div><button type="button" className="text-button" onClick={() => { setDuplicateSource(null); setDuplicateDraft(null); setError(''); setNotice(''); }}>Close</button></div>
      <form className="entity-form" onSubmit={saveDuplicate}>
        <label>Product name<input required maxLength={120} value={duplicateDraft.name} onChange={event => setDuplicateDraft(current => current && ({ ...current, name: event.target.value }))}/></label>
        <label>New SKU (optional)<input maxLength={80} value={duplicateDraft.sku} onChange={event => setDuplicateDraft(current => current && ({ ...current, sku: event.target.value }))}/></label>
        <label>Barcode (optional)<input maxLength={80} value={duplicateDraft.barcode} onChange={event => setDuplicateDraft(current => current && ({ ...current, barcode: event.target.value }))}/></label>
        <label>Brand<select value={duplicateDraft.brand} onChange={event => setDuplicateDraft(current => current && ({ ...current, brand: event.target.value }))}><option value="">No brand</option>{brands.map(brand => <option key={brand}>{brand}</option>)}</select></label>
        <label>Primary supplier<select value={duplicateDraft.supplierId || ''} onChange={event => setDuplicateDraft(current => current && ({ ...current, supplierId: event.target.value }))}><option value="">No supplier</option>{suppliers.map(supplier => <option key={supplier.id} value={supplier.id}>{supplier.name}</option>)}</select></label>
        <label>Category<select required value={duplicateDraft.category} onChange={event => setDuplicateDraft(current => current && ({ ...current, category: event.target.value }))}>{categories.map(category => <option key={category}>{category}</option>)}</select></label>
        <label>Product type<select value={duplicateDraft.type} onChange={event => setDuplicateDraft(current => current && ({ ...current, type: event.target.value as DuplicateDraft['type'] }))}>{activeTypes.map(type => <option key={type.id} value={type.id}>{type.label}</option>)}</select></label>
        <label>Unit<select required value={duplicateDraft.unitId} onChange={event => setDuplicateDraft(current => current && ({ ...current, unitId: event.target.value }))}>{units.map(unit => <option key={unit.id} value={unit.id}>{unit.name}</option>)}</select></label>
        {showCost && <label>Initial cost<input type="number" min="0" step="0.01" required value={duplicateDraft.cost} onChange={event => setDuplicateDraft(current => current && ({ ...current, cost: event.target.value }))}/></label>}
        <label>Retail price<input type="number" min="0" step="0.01" required value={duplicateDraft.retailPrice} onChange={event => setDuplicateDraft(current => current && ({ ...current, retailPrice: event.target.value }))}/></label>
        {showCost && <label>Wholesale price<input type="number" min="0" step="0.01" value={duplicateDraft.wholesalePrice || ''} onChange={event => setDuplicateDraft(current => current && ({ ...current, wholesalePrice: event.target.value }))}/></label>}
        <label>Minimum stock<input type="number" min="0" step={Math.pow(10, -(units.find(unit => unit.id === duplicateDraft.unitId)?.precision ?? 3))} required value={duplicateDraft.minimumStock} onChange={event => setDuplicateDraft(current => current && ({ ...current, minimumStock: event.target.value }))}/></label>
        <label className="checkbox-row"><input type="checkbox" checked={duplicateDraft.trackStock} onChange={event => setDuplicateDraft(current => current && ({ ...current, trackStock: event.target.checked }))}/> Track inventory quantity</label>
        <label className="full-field">Description<textarea rows={2} maxLength={1000} value={duplicateDraft.description} onChange={event => setDuplicateDraft(current => current && ({ ...current, description: event.target.value }))}/></label>
        {error && <p className="form-error full-field" role="alert">{error}</p>}{notice && <p className="sync-notice full-field" role="status">{notice}</p>}
        <button className="primary-link form-submit full-field" disabled={busy || !categories.length || !activeTypes.length || !units.length}>{busy ? 'Saving…' : 'Create product copy'}</button>
      </form>
    </section>}
    {selected && draft && canManage && <section className="form-panel product-edit-panel"><div className="form-panel-head"><div><h3>Edit {selected.name}</h3><p>Cost and stock unit stay controlled by purchasing and inventory records.</p></div><button type="button" className="text-button" onClick={() => { setSelected(null); setDraft(null); setError(''); setNotice(''); }}>Close</button></div>
      <form className="entity-form" onSubmit={save}>
        <label>Product name<input required maxLength={120} value={draft.name} onChange={event => setDraft(current => current && ({ ...current, name: event.target.value }))}/></label>
        <label>SKU (optional)<input maxLength={80} value={draft.sku} onChange={event => setDraft(current => current && ({ ...current, sku: event.target.value }))}/></label>
        <label>Barcode (optional)<input maxLength={80} value={draft.barcode} onChange={event => setDraft(current => current && ({ ...current, barcode: event.target.value }))}/></label>
        <label>Brand<select value={draft.brand} onChange={event => setDraft(current => current && ({ ...current, brand: event.target.value }))}><option value="">No brand</option>{selected.brand && !brands.includes(selected.brand) && <option value={selected.brand}>{selected.brand} (inactive)</option>}{brands.map(brand => <option key={brand}>{brand}</option>)}</select></label>
        <label>Primary supplier<select value={draft.supplierId} onChange={event => setDraft(current => current && ({ ...current, supplierId: event.target.value }))}><option value="">No supplier</option>{selected.supplierId && !suppliers.some(supplier => supplier.id === selected.supplierId) && <option value={selected.supplierId}>{selected.supplierName || 'Inactive supplier'} (inactive)</option>}{suppliers.map(supplier => <option key={supplier.id} value={supplier.id}>{supplier.name}</option>)}</select></label>
        <label>Category<select value={draft.category} onChange={event => setDraft(current => current && ({ ...current, category: event.target.value }))}>{!categories.includes(selected.category) && <option value={selected.category}>{selected.category} (inactive)</option>}{categories.map(category => <option key={category}>{category}</option>)}</select></label>
        <label>Product type<select value={draft.type} onChange={event => setDraft(current => current && ({ ...current, type: event.target.value }))}>{!activeTypes.some(type => type.id === selected.type) && <option value={selected.type}>{productTypes.find(type => type.id === selected.type)?.label || selected.type} (inactive)</option>}{activeTypes.map(type => <option key={type.id} value={type.id}>{type.label}</option>)}</select></label>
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
    <div className={`table-wrap ${recordTable.adaptive}`}><table role="table"><thead role="rowgroup" data-card-selectable={canManage || undefined}><tr role="row">{canManage && <th role="columnheader" data-card-select-all><label><input type="checkbox" aria-label="Select all eligible active products for barcode labels" checked={labelableRows.length > 0 && labelableRows.every(row => selectedLabelIds.has(row.id))} onChange={event => setSelectedLabelIds(current => { const next = new Set(current); for (const row of labelableRows) event.target.checked ? next.add(row.id) : next.delete(row.id); return next; })}/><span className={recordTable.mobileOnly}>Select all barcode labels</span></label></th>}<th role="columnheader">Product</th><th role="columnheader">SKU / Barcode</th><th role="columnheader">Category</th><th role="columnheader">Retail price</th>{showCost && <th role="columnheader">Cost</th>}<th role="columnheader">Unit</th>{canManage && <th role="columnheader">State / actions</th>}</tr></thead><tbody role="rowgroup">{visibleRows.map(row => <tr role="row" key={row.id}>{canManage && <td role="cell" data-label="Barcode label"><input type="checkbox" aria-label={`Select ${row.name} for barcode labels`} title={row.active && canEncodeCode128B(row.barcode || row.sku) ? '' : 'Only active products with a barcode or SKU of up to 24 printable ASCII characters can be labelled.'} disabled={!row.active || !canEncodeCode128B(row.barcode || row.sku)} checked={selectedLabelIds.has(row.id)} onChange={event => setSelectedLabelIds(current => { const next = new Set(current); event.target.checked ? next.add(row.id) : next.delete(row.id); return next; })}/></td>}<td role="cell" data-card-main data-label="Product"><b>{row.name}</b><small>{productTypes.find(type => type.id === row.type)?.label || row.type.replaceAll('_', ' ')}</small>{row.brand && <small>Brand: {row.brand}</small>}{row.supplierName && <small>Supplier: {row.supplierName}</small>}</td><td role="cell" data-label="SKU / Barcode">{row.sku || 'No SKU'}<small>{row.barcode || 'No barcode'}</small></td><td role="cell" data-label="Category">{row.category}</td><td role="cell" data-label="Retail price">{row.retailPrice}</td>{showCost && <td role="cell" data-label="Cost">{row.cost || '—'}</td>}<td role="cell" data-label="Unit">{units.find(unit => unit.id === row.unitId)?.name || row.unitId}</td>{canManage && <td role="cell" data-card-actions data-label="State / actions"><div className={catalogStyles.actions}><span className={row.active ? catalogStyles.active : catalogStyles.inactive}>{row.active ? 'Active' : 'Inactive'}</span><button type="button" className="outline-button" onClick={() => void openEditor(row)}>Edit</button><button type="button" className="outline-button" onClick={() => openDuplicate(row)}>Duplicate</button></div></td>}</tr>)}</tbody></table>{visibleRows.length === 0 && <p className="table-empty">No products match this view.</p>}</div>
    {canManage && <BarcodePrintSheet products={selectedLabelRows.map(({ id, name, sku, barcode }) => ({ id, name, sku, barcode }))} copies={labelCopies}/>}
  </>;
}
