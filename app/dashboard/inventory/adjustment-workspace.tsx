'use client';

import responsive from './inventory-responsive.module.css';

import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react';
import { useRouter } from 'next/navigation';
import Decimal from 'decimal.js';
import { commitOfflineOperation } from '@/lib/offline/outbox';
import { getLocalDatabase, prepareUserSync } from '@/lib/offline/database';
import { decryptPayload } from '@/lib/offline/crypto';
import { syncPendingOperations } from '@/lib/offline/sync-client';

type Product = { id: string; name: string; sku: string; unitId: string; unitName: string; precision: number; unitCost: string };
type Location = { id: string; name: string; divisionIds: string[] };
export type AdjustmentRow = { id: string; adjustmentNumber: string; division: string; locationName: string; productName: string; sku: string; quantityDelta: string; unitName: string; totalCost: string; reason: string; occurredAt: string; status: string };
type Props = { products: Product[]; locations: Location[]; balances: Record<string, { onHand: string; available: string; unitCost: string }>; userId: string; role: string; serverRows: AdjustmentRow[]; includePending?: boolean };
const divisions = [{ id: 'aquarium-shop', name: 'Aquarium Shop' }, { id: 'fish-farm', name: 'Fish Farm' }, { id: 'aquarium-service', name: 'Aquarium Service' }];
const reasons = [{ id: 'stocktake', name: 'Count correction' }, { id: 'damage', name: 'Damage or loss' }, { id: 'found', name: 'Found stock' }, { id: 'opening-balance', name: 'Opening balance' }, { id: 'other', name: 'Other' }];
const reasonName = (reason: string) => reasons.find(row => row.id === reason)?.name || reason;

export function AdjustmentWorkspace({ products, locations, balances, userId, role, serverRows, includePending }: Props) {
  const router = useRouter();
  const [divisionId, setDivisionId] = useState('aquarium-shop');
  const [locationId, setLocationId] = useState(locations.find(row => row.divisionIds.includes('aquarium-shop'))?.id || '');
  const [productId, setProductId] = useState(products[0]?.id || '');
  const [deltaText, setDeltaText] = useState('');
  const [unitCostEdit, setUnitCostEdit] = useState<{ key: string; value: string } | null>(null);
  const [reason, setReason] = useState('stocktake');
  const [notes, setNotes] = useState('');
  const [rows, setRows] = useState(serverRows);
  const [busy, setBusy] = useState(false), [error, setError] = useState(''), [notice, setNotice] = useState('');
  const locationsForDivision = useMemo(() => locations.filter(location => location.divisionIds.includes(divisionId)), [locations, divisionId]);
  const product = products.find(row => row.id === productId);
  const location = locations.find(row => row.id === locationId);
  const balance = balances[`${productId}|${locationId}`] || { onHand: '0', available: '0', unitCost: product?.unitCost ?? '0.00' };
  const balanceKey = `${productId}|${locationId}`;
  const unitCostText = unitCostEdit?.key === balanceKey ? unitCostEdit.value : balance.unitCost;

  const refreshLocalRows = useCallback(async () => {
    try {
      if (includePending === false) { setRows(serverRows); return; }
      await prepareUserSync(userId, role);
      const local = await getLocalDatabase().scopedEntities.where('[userId+collection]').equals([userId, 'inventory_adjustments']).toArray();
      const combined = new Map(serverRows.map(row => [row.id, row]));
      for (const entity of local) {
        if (includePending === true && entity.updatedAt !== 0 && entity.serverRevision !== 0) continue;
        const row = await decryptPayload<Partial<AdjustmentRow>>(entity.encryptedData);
        if (typeof row.id === 'string' && !combined.has(row.id)) combined.set(row.id, {
          id: row.id, adjustmentNumber: row.adjustmentNumber || 'Pending synchronization',
          division: row.division || entity.divisionId, locationName: row.locationName || '',
          productName: row.productName || '', sku: row.sku || '', quantityDelta: row.quantityDelta || '',
          unitName: row.unitName || '', totalCost: row.totalCost || '—', reason: row.reason || '',
          occurredAt: row.occurredAt || '', status: row.status || 'pending-sync'
        });
      }
      setRows([...combined.values()].sort((a, b) => b.occurredAt.localeCompare(a.occurredAt)));
    } catch { setRows(serverRows); }
  }, [serverRows, userId, role, includePending]);

  useEffect(() => {
    const timer = window.setTimeout(() => void refreshLocalRows(), 0);
    window.addEventListener('bw-local-data-updated', refreshLocalRows);
    return () => { window.clearTimeout(timer); window.removeEventListener('bw-local-data-updated', refreshLocalRows); };
  }, [refreshLocalRows]);

  function changeDivision(nextDivision: string) {
    const available = locations.filter(row => row.divisionIds.includes(nextDivision));
    setDivisionId(nextDivision); setLocationId(available[0]?.id || '');
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); setBusy(true); setError(''); setNotice('');
    try {
      if (!product || !location) throw new Error('Choose a product and location in the selected division.');
      const delta = new Decimal(deltaText);
      if (!delta.isFinite() || delta.isZero() || delta.decimalPlaces() > product.precision) throw new Error(`Enter a non-zero quantity using up to ${product.precision} decimal places.`);
      if (delta.isNegative() && delta.abs().gt(new Decimal(balance.available))) throw new Error('The decrease exceeds stock available after reservations and offline allocations.');
      const unitCost = delta.isPositive() ? new Decimal(unitCostText) : undefined;
      if (unitCost && (!unitCost.isFinite() || unitCost.isNegative() || unitCost.decimalPlaces() > 2)) throw new Error('Enter a valid unit cost with up to two decimal places.');
      if (reason === 'other' && !notes.trim()) throw new Error('Add a note explaining this adjustment.');
      const adjustmentId = crypto.randomUUID();
      const record = {
        adjustmentId, divisionId, locationId, productId, quantityDelta: delta.toFixed(product.precision),
        ...(unitCost ? { unitCost: unitCost.toFixed(2) } : {}), reason,
        originMode: navigator.onLine ? 'online' : 'offline', notes: notes.trim()
      };

      const saveOffline = async () => {
        const localRow: AdjustmentRow = {
          id: adjustmentId, adjustmentNumber: 'Pending synchronization', division: divisions.find(row => row.id === divisionId)?.name || divisionId,
          locationName: location.name, productName: product.name, sku: product.sku,
          quantityDelta: record.quantityDelta, unitName: product.unitName, totalCost: '—', reason,
          occurredAt: new Date().toISOString(), status: 'pending-sync'
        };
        await commitOfflineOperation({
          operation: { operationId: adjustmentId, createdByUserId: userId, schemaVersion: 1, kind: 'inventory.adjust', divisionId, payload: { recordId: adjustmentId, record } },
          projections: [{ collection: 'inventory_adjustments', id: adjustmentId, divisionId, data: localRow as unknown as Record<string, unknown>, serverRevision: 0, updatedAt: 0 }]
        });
        window.dispatchEvent(new CustomEvent('bw-local-data-updated'));
        window.dispatchEvent(new CustomEvent('bw-outbox-pending'));
        if (navigator.onLine) await syncPendingOperations(userId);
        const queued = await getLocalDatabase().outbox.get(adjustmentId);
        setDeltaText(''); setNotes(''); setUnitCostEdit(null);
        if (queued?.status === 'conflict' || queued?.status === 'rejected') setNotice(`Saved on this device; review required before stock changes: ${queued.lastError || 'the server needs more information.'}`);
        else setNotice(queued ? 'Adjustment saved on this device. Stock will change after synchronization.' : 'Adjustment synchronized and stock changed.');
        if (!queued) router.refresh();
      };

      if (!navigator.onLine) { await saveOffline(); return; }
      let response: Response;
      try { response = await fetch('/api/inventory/adjustments', { method: 'POST', headers: { 'Content-Type': 'application/json' }, credentials: 'same-origin', body: JSON.stringify(record) }); }
      catch { await saveOffline(); return; }
      const result = await response.json() as { adjustment?: { adjustmentNumber: string; totalCost: string }; error?: string };
      if (!response.ok) { if (response.status >= 500) { await saveOffline(); return; } throw new Error(result.error || 'Adjustment could not be saved.'); }
      setDeltaText(''); setNotes(''); setUnitCostEdit(null); setNotice(`Adjustment ${result.adjustment?.adjustmentNumber || ''} completed · value LKR ${result.adjustment?.totalCost || '0.00'}.`); router.refresh();
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'Adjustment could not be saved.'); }
    finally { setBusy(false); }
  }

  return <>
    <section className="form-panel">
      <div className="form-panel-head"><div><h3>Adjust location stock</h3><p>Use a positive quantity to add stock or a negative quantity to remove it. Every saved adjustment creates an immutable movement and accounting entry.</p>{notice && <p className="sync-notice" role="status">{notice}</p>}</div></div>
      <form className={`entity-form transfer-form ${responsive.operation}`} onSubmit={submit}>
        <label>Division<select value={divisionId} onChange={event => changeDivision(event.target.value)}>{divisions.map(row => <option value={row.id} key={row.id}>{row.name}</option>)}</select></label>
        <label>Location<select value={locationId} onChange={event => setLocationId(event.target.value)} required>{locationsForDivision.map(row => <option value={row.id} key={row.id}>{row.name}</option>)}</select></label>
        <label>Product<select value={productId} onChange={event => setProductId(event.target.value)} required>{products.map(row => <option value={row.id} key={row.id}>{row.name} · {row.sku}</option>)}</select></label>
        <label>Quantity change ({product?.unitName || 'unit'})<input type="number" step={product?.precision === 0 ? '1' : product?.precision === 1 ? '0.1' : product?.precision === 2 ? '0.01' : '0.001'} value={deltaText} onChange={event => setDeltaText(event.target.value)} placeholder="e.g. 2 or -1" required /></label>
        {Number(deltaText) > 0 && <label>Unit cost (LKR)<input type="number" min="0" step="0.01" value={unitCostText} onChange={event => setUnitCostEdit({ key: balanceKey, value: event.target.value })} required /></label>}
        <label>Reason<select value={reason} onChange={event => setReason(event.target.value)}>{reasons.map(row => <option value={row.id} key={row.id}>{row.name}</option>)}</select></label>
        <label className="full-field">Notes<textarea value={notes} onChange={event => setNotes(event.target.value)} maxLength={500} rows={2} placeholder="Optional context; required for Other" /></label>
        <div className="full-field transfer-availability">On hand: <b>{new Decimal(balance.onHand).toFixed(product?.precision ?? 3)} {product?.unitName || ''}</b> · Available: <b>{new Decimal(balance.available).toFixed(product?.precision ?? 3)} {product?.unitName || ''}</b></div>
        {error && <p className="form-error full-field" role="alert">{error}</p>}
        <div className="full-field transfer-actions"><p>Offline adjustments remain pending and do not change the displayed stock until the server accepts them. Stock decreases are rechecked against current reservations and allocations.</p><button className="form-submit" disabled={busy || !products.length || !locationsForDivision.length}>{busy ? 'Saving…' : 'Save adjustment'}</button></div>
      </form>
    </section>
    <div className="table-wrap"><table><thead><tr><th>Adjustment</th><th>Product</th><th>Location</th><th>Change</th><th>Reason</th><th>Value</th><th>Status</th></tr></thead><tbody>{rows.map(row => <tr key={row.id}><td><b>{row.adjustmentNumber}</b><small>{row.occurredAt ? new Date(row.occurredAt).toLocaleDateString('en-LK') : ''}</small></td><td><b>{row.productName}</b><small>{row.sku}</small></td><td>{row.locationName}</td><td>{row.quantityDelta} {row.unitName}</td><td>{reasonName(row.reason)}</td><td>{row.totalCost === '—' ? '—' : `LKR ${row.totalCost}`}</td><td>{row.status === 'pending-sync' ? 'Pending synchronization' : row.status}</td></tr>)}</tbody></table>{rows.length === 0 && <p className="table-empty">No inventory adjustments yet.</p>}</div>
  </>;
}
