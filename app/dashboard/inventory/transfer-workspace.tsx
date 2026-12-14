'use client';

import responsive from './inventory-responsive.module.css';

import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { useRouter } from 'next/navigation';
import Decimal from 'decimal.js';
import { MAX_TRANSFER_LINES } from '@/lib/validation/transfer';
import { commitOfflineOperation } from '@/lib/offline/outbox';
import { getLocalDatabase, prepareUserSync } from '@/lib/offline/database';
import { decryptPayload } from '@/lib/offline/crypto';
import { syncPendingOperations } from '@/lib/offline/sync-client';

type Product = { id: string; name: string; sku: string; unitId: string; unitName: string; precision: number };
type Line = { key: number; productId: string; amount: string };
type Location = { id: string; name: string; divisionIds: string[] };
export type TransferRow = { id: string; transferNumber: string; division: string; sourceLocationName: string; destinationLocationName: string; productName: string; sku: string; quantity: string; unitName: string; totalCost: string; occurredAt: string; status: string };
type Props = { products: Product[]; locations: Location[]; availableStock: Record<string, string>; userId: string; role: string; serverRows: TransferRow[]; includePending?: boolean };
const divisions = [{ id: 'aquarium-shop', name: 'Aquarium Shop' }, { id: 'fish-farm', name: 'Fish Farm' }, { id: 'aquarium-service', name: 'Aquarium Service' }];

export function TransferWorkspace({ products, locations, availableStock, userId, role, serverRows, includePending }: Props) {
  const router = useRouter();
  const [sourceLocationId, setSourceLocationId] = useState(locations.find(row => row.id === 'main-warehouse')?.id || '');
  const [destinationLocationId, setDestinationLocationId] = useState(locations.find(row => row.id === 'aquarium-shop')?.id || '');
  const [lines, setLines] = useState<Line[]>([{ key: 1, productId: '', amount: '1' }]);
  const [rows, setRows] = useState(serverRows);
  const [busy, setBusy] = useState(false), [error, setError] = useState(''), [notice, setNotice] = useState('');
  const sourceLocation = locations.find(row => row.id === sourceLocationId);
  const destinationLocation = locations.find(row => row.id === destinationLocationId);
  const available = (productId: string) => new Decimal(availableStock[`${productId}|${sourceLocationId}`] || '0');
  const update = (key: number, value: Partial<Line>) => setLines(current => current.map(line => line.key === key ? {...line, ...value} : line));
  const addLine = () => setLines(current => [...current, {key: Math.max(0, ...current.map(row => row.key))+1, productId:'', amount:'1'}]);
  const resetLines = () => setLines([{key:1, productId:'', amount:'1'}]);

  const refreshLocalRows = useCallback(async () => {
    try {
      if (includePending === false) { setRows(serverRows); return; }
      await prepareUserSync(userId, role);
      const local = await getLocalDatabase().scopedEntities.where('[userId+collection]').equals([userId, 'inventory_transfers']).toArray();
      const combined = new Map(serverRows.map(row => [row.id, row]));
      for (const entity of local) {
        if (includePending === true && entity.updatedAt !== 0 && entity.serverRevision !== 0) continue;
        const row = await decryptPayload<Partial<TransferRow> & { batchNumber?: string }>(entity.encryptedData);
        if (typeof row.id === 'string' && !combined.has(row.id)) combined.set(row.id, {
          id: row.id, transferNumber: row.batchNumber || row.transferNumber || 'Pending synchronization', division: row.division || entity.divisionId,
          sourceLocationName: row.sourceLocationName || '', destinationLocationName: row.destinationLocationName || '',
          productName: row.productName || '', sku: row.sku || '', quantity: row.quantity || '', unitName: row.unitName || '',
          totalCost: row.totalCost || '—', occurredAt: row.occurredAt || '', status: row.status || 'pending-sync'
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

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); setBusy(true); setError(''); setNotice('');
    try {
      if (!sourceLocation || !destinationLocation) throw new Error('Choose two locations.');
      if (sourceLocationId === destinationLocationId) throw new Error('Choose two different locations.');
      const items = lines.map(line => {
        const product = products.find(row => row.id === line.productId);
        if (!product) throw new Error('Choose a product on each line.');
        const quantity = new Decimal(line.amount);
        if (!quantity.isFinite() || quantity.lte(0) || quantity.decimalPlaces() > product.precision) throw new Error(`Enter a valid quantity for ${product.name}.`);
        if (navigator.onLine && available(product.id).lt(quantity)) throw new Error(`Not enough stock for ${product.name} at the source.`);
        return {productId:product.id,quantity:quantity.toFixed(product.precision)};
      });
      if (new Set(items.map(item => item.productId)).size !== items.length) throw new Error('Use one line per product.');
      const divisionId = sourceLocation.divisionIds.length === 1 ? sourceLocation.divisionIds[0] : sourceLocation.divisionIds.find(id => destinationLocation.divisionIds.includes(id)) ?? sourceLocation.divisionIds[0];
      const destinationDivisionId = destinationLocation.divisionIds.includes(divisionId) ? divisionId : destinationLocation.divisionIds[0];
      if (!divisionId || !destinationDivisionId) throw new Error('The selected locations need a business division.');
      const transferId = crypto.randomUUID();
      const record = { transferId, divisionId, ...(destinationDivisionId !== divisionId ? { destinationDivisionId } : {}), sourceLocationId, destinationLocationId, items, originMode: navigator.onLine ? 'online' : 'offline', notes: '' };

      const saveOffline = async () => {
        const localRow: TransferRow = {
          id: transferId, transferNumber: 'Pending synchronization', division: divisions.find(row => row.id === divisionId)?.name || divisionId,
          sourceLocationName: sourceLocation.name, destinationLocationName: destinationLocation.name, productName: `${items.length} product line${items.length === 1 ? '' : 's'}`, sku: '',
          quantity: '—', unitName: '', totalCost: '—', occurredAt: new Date().toISOString(), status: 'pending-sync'
        };
        await commitOfflineOperation({
          operation: { operationId: transferId, createdByUserId: userId, schemaVersion: 1, kind: 'inventory.transfer', divisionId, payload: { recordId: transferId, record } },
          projections: [{ collection: 'inventory_transfers', id: transferId, divisionId, data: localRow as unknown as Record<string, unknown>, serverRevision: 0, updatedAt: 0 }]
        });
        window.dispatchEvent(new CustomEvent('bw-local-data-updated'));
        window.dispatchEvent(new CustomEvent('bw-outbox-pending'));
        if (navigator.onLine) await syncPendingOperations(userId);
        const queued = await getLocalDatabase().outbox.get(transferId);
        resetLines();
        if (queued?.status === 'conflict' || queued?.status === 'rejected') setNotice(`Saved on this device; review required before stock moves: ${queued.lastError || 'the server needs more information.'}`);
        else setNotice(queued ? 'Transfer saved on this device. Cloud stock will move after synchronization.' : 'Transfer synchronized and stock moved.');
        if (!queued) router.refresh();
      };

      if (!navigator.onLine) { await saveOffline(); return; }
      let response: Response;
      try { response = await fetch('/api/inventory/transfers', { method: 'POST', headers: { 'Content-Type': 'application/json' }, credentials: 'same-origin', body: JSON.stringify(record) }); }
      catch { await saveOffline(); return; }
      const result = await response.json() as { transfer?: { transferNumber: string; totalCost: string }; error?: string };
      if (!response.ok) { if (response.status >= 500) { await saveOffline(); return; } throw new Error(result.error || 'Transfer could not be saved.'); }
      resetLines(); setNotice(`Transfer ${result.transfer?.transferNumber || ''} completed · value LKR ${result.transfer?.totalCost || '0.00'}.`); router.refresh();
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'Transfer could not be saved.'); }
    finally { setBusy(false); }
  }

  return <>
    <section className="form-panel">
      <div className="form-panel-head"><div><h3>Move stock between locations</h3><p>Transfer preserves the source weighted-average cost. Choose up to 30 products for one transfer. No items move if any line fails.</p>{notice && <p className="sync-notice" role="status">{notice}</p>}</div></div>
      <form className={`entity-form transfer-form ${responsive.operation}`} onSubmit={submit}>
        <label>From location<select value={sourceLocationId} onChange={event => { const id = event.target.value; setSourceLocationId(id); if (id === destinationLocationId) setDestinationLocationId(locations.find(row => row.id !== id)?.id || ''); }} required>{locations.map(row => <option value={row.id} key={row.id}>{row.name}</option>)}</select></label>
        <label>To location<select value={destinationLocationId} onChange={event => setDestinationLocationId(event.target.value)} required>{locations.filter(row => row.id !== sourceLocationId).map(row => <option value={row.id} key={row.id}>{row.name}</option>)}</select></label>
        <div className="full-field">
          <div className="purchase-lines-head"><h4>Items to transfer</h4><button className="outline-button" type="button" disabled={busy || lines.length >= Math.min(products.length, MAX_TRANSFER_LINES)} onClick={addLine}>Add item</button></div>
          {lines.map((line, index) => {
            const product = products.find(row => row.id === line.productId);
            return <div className="purchase-line" key={line.key}>
              <select aria-label={`Product ${index + 1}`} value={line.productId} onChange={event => update(line.key,{productId:event.target.value})} required><option value="">Select product</option>{products.filter(row => row.id === line.productId || !lines.some(other => other.productId === row.id)).map(row => <option value={row.id} key={row.id}>{row.name} · {row.sku}</option>)}</select>
              <input aria-label={`Quantity ${index + 1}`} type="number" min={product ? 10 ** -product.precision : '0.001'} step={product ? 10 ** -product.precision : '0.001'} value={line.amount} onChange={event => update(line.key,{amount:event.target.value})} required />
              <small>{product ? `${available(product.id).toFixed(product.precision)} ${product.unitName} available` : 'Select a product'}</small>
              <button className="text-button" type="button" disabled={lines.length === 1 || busy} onClick={() => setLines(current => current.filter(row => row.key !== line.key))}>Remove</button>
            </div>;
          })}
        </div>
        {error && <p className="form-error full-field" role="alert">{error}</p>}
        <div className="full-field transfer-actions"><p>Offline transfers stay pending and do not reserve stock. The server rechecks available stock before moving it.</p><button className="form-submit" disabled={busy || !products.length || locations.length < 2}>{busy ? 'Moving…' : 'Transfer stock'}</button></div>
      </form>
    </section>
    <div className="table-wrap"><table><thead><tr><th>Transfer</th><th>Product</th><th>From</th><th>To</th><th>Quantity</th><th>Value</th><th>Status</th></tr></thead><tbody>{rows.map(row => <tr key={row.id}><td><b>{row.transferNumber}</b><small>{row.occurredAt ? new Date(row.occurredAt).toLocaleDateString('en-LK') : ''}</small></td><td><b>{row.productName}</b><small>{row.sku}</small></td><td>{row.sourceLocationName}</td><td>{row.destinationLocationName}</td><td>{row.quantity} {row.unitName}</td><td>{row.totalCost === '—' ? '—' : `LKR ${row.totalCost}`}</td><td>{row.status === 'pending-sync' ? 'Pending synchronization' : row.status}</td></tr>)}</tbody></table>{rows.length === 0 && <p className="table-empty">No stock transfers yet.</p>}</div>
  </>;
}
