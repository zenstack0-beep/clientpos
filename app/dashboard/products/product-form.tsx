'use client';

import { useState, type FormEvent } from 'react';
import { useRouter } from 'next/navigation';
import { commitOfflineOperation } from '@/lib/offline/outbox';
import { getLocalDatabase } from '@/lib/offline/database';
import { syncPendingOperations } from '@/lib/offline/sync-client';

type Props = { categories: string[]; units: Array<{ id: string; name: string; precision: number }>; suppliers: Array<{ id: string; name: string }>; userId: string; defaultLowStockLevel?: number };

export function ProductForm({ categories, units, suppliers, userId, defaultLowStockLevel = 0 }: Props) {
  const [open, setOpen] = useState(false), [error, setError] = useState(''), [notice, setNotice] = useState(''), [busy, setBusy] = useState(false);
  const router = useRouter();
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); setBusy(true); setError('');
    const form = event.currentTarget;
    const data = new FormData(form);
    const body: Record<string, FormDataEntryValue | boolean> = Object.fromEntries(data.entries()); body.trackStock = data.get('trackStock') === 'on';
    const selectedSupplier = suppliers.find(supplier => supplier.id === String(body.supplierId || ''));
    const recordId = crypto.randomUUID(), operationId = crypto.randomUUID();
    try {
      await commitOfflineOperation({
        operation: { operationId, createdByUserId: userId, schemaVersion: 1, kind: 'product.upsert', divisionId: 'aquarium-shop', payload: { recordId, record: body } },
        projections: [{ collection: 'products', id: recordId, divisionId: 'aquarium-shop', data: { id: recordId, ...body, ...(selectedSupplier ? { supplierName: selectedSupplier.name } : {}) }, serverRevision: 0, updatedAt: 0 }]
      });
      window.dispatchEvent(new CustomEvent('bw-local-data-updated'));
      window.dispatchEvent(new CustomEvent('bw-outbox-pending'));
      if (navigator.onLine) await syncPendingOperations(userId);
      const pending = await getLocalDatabase().outbox.get(operationId);
      if (pending?.status === 'conflict' || pending?.status === 'rejected') throw new Error(`Saved on this device, but sync needs attention: ${pending.lastError || 'resolve this record before syncing.'}`);
      form.reset(); setOpen(false); setNotice(pending ? 'Saved on this device. It will sync when the connection returns.' : 'Product saved and synchronized.');
      if (!pending) router.refresh();
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'Product could not be saved.'); }
    finally { setBusy(false); }
  }
  return <section className="form-panel"><div className="form-panel-head"><div><h3>Catalogue items</h3><p>Product definitions are shared by all divisions.</p>{notice && <p className="sync-notice" role="status">{notice}</p>}</div><button type="button" className="outline-button" onClick={() => setOpen(!open)}>{open ? 'Close' : 'Add product'}</button></div>{open && <form className="entity-form" onSubmit={submit}><label>Product name<input name="name" required maxLength={120}/></label><label>SKU<input name="sku" required maxLength={80}/></label><label>Barcode<input name="barcode" maxLength={80}/></label><label>Brand<input name="brand" maxLength={120}/></label><label>Primary supplier<select name="supplierId" defaultValue=""><option value="">No supplier</option>{suppliers.map(supplier => <option key={supplier.id} value={supplier.id}>{supplier.name}</option>)}</select></label><label>Category<select name="category" required defaultValue=""><option value="" disabled>Select category</option>{categories.map(category => <option key={category}>{category}</option>)}</select></label><label>Product type<select name="type" defaultValue="equipment"><option value="live_fish">Live fish</option><option value="equipment">Aquarium equipment</option><option value="accessory">Accessory</option><option value="food">Fish food</option><option value="medicine">Medicine</option><option value="consumable">Consumable</option><option value="service">Service item</option><option value="non_stock">Non-stock item</option></select></label><label>Unit<select name="unitId" required defaultValue=""><option value="" disabled>Select unit</option>{units.map(unit => <option key={unit.id} value={unit.id}>{unit.name}</option>)}</select></label><label>Purchase cost<input name="cost" type="number" min="0" step="0.01" required defaultValue="0.00"/></label><label>Retail price<input name="retailPrice" type="number" min="0" step="0.01" required/></label><label>Wholesale price<input name="wholesalePrice" type="number" min="0" step="0.01"/></label><label>Minimum stock<input name="minimumStock" type="number" min="0" step="0.001" required defaultValue={String(defaultLowStockLevel)}/></label><label className="checkbox-row"><input name="trackStock" type="checkbox" defaultChecked/> Track inventory quantity</label><label className="full-field">Description<textarea name="description" rows={2} maxLength={1000}/></label>{error && <p className="form-error full-field" role="alert">{error}</p>}<button className="primary-link form-submit full-field" disabled={busy || !categories.length || !units.length}>{busy ? 'Saving…' : 'Save product'}</button></form>}</section>;
}
