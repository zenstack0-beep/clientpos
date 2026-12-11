'use client';

import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react';
import { useRouter } from 'next/navigation';
import Decimal from 'decimal.js';
import { commitOfflineOperation } from '@/lib/offline/outbox';
import { getLocalDatabase, prepareUserSync } from '@/lib/offline/database';
import { decryptPayload } from '@/lib/offline/crypto';
import { syncPendingOperations } from '@/lib/offline/sync-client';

type Product = { id: string; name: string; sku: string; unitId: string; unitName: string; precision: number };
type Location = { id: string; name: string; divisionIds: string[] };
export type TransferRow = { id: string; transferNumber: string; division: string; sourceLocationName: string; destinationLocationName: string; productName: string; sku: string; quantity: string; unitName: string; totalCost: string; occurredAt: string; status: string };
type Props = { products: Product[]; locations: Location[]; availableStock: Record<string, string>; userId: string; role: string; serverRows: TransferRow[]; includePending?: boolean };
const divisions = [{ id: 'aquarium-shop', name: 'Aquarium Shop' }, { id: 'fish-farm', name: 'Fish Farm' }, { id: 'aquarium-service', name: 'Aquarium Service' }];

export function TransferWorkspace({ products, locations, availableStock, userId, role, serverRows, includePending }: Props) {
  const router = useRouter();
  const [divisionId, setDivisionId] = useState('aquarium-shop');
  const [sourceLocationId, setSourceLocationId] = useState(locations.find(row => row.divisionIds.includes('aquarium-shop'))?.id || '');
  const [destinationLocationId, setDestinationLocationId] = useState(locations.find(row => row.divisionIds.includes('aquarium-shop') && row.id !== sourceLocationId)?.id || '');
  const [productId, setProductId] = useState(products[0]?.id || '');
  const [amount, setAmount] = useState('1');
  const [rows, setRows] = useState(serverRows);
  const [busy, setBusy] = useState(false), [error, setError] = useState(''), [notice, setNotice] = useState('');
  const locationsForDivision = useMemo(() => locations.filter(location => location.divisionIds.includes(divisionId)), [locations, divisionId]);
  const product = products.find(row => row.id === productId);
  const sourceLocation = locations.find(row => row.id === sourceLocationId);
  const destinationLocation = locations.find(row => row.id === destinationLocationId);
  const sourceAvailable = new Decimal(availableStock[`${productId}|${sourceLocationId}`] || '0');

  const refreshLocalRows = useCallback(async () => {
    try {
      if (includePending === false) { setRows(serverRows); return; }
      await prepareUserSync(userId, role);
      const local = await getLocalDatabase().scopedEntities.where('[userId+collection]').equals([userId, 'inventory_transfers']).toArray();
      const combined = new Map(serverRows.map(row => [row.id, row]));
      for (const entity of local) {
        if (includePending === true && entity.updatedAt !== 0 && entity.serverRevision !== 0) continue;
        const row = await decryptPayload<Partial<TransferRow>>(entity.encryptedData);
        if (typeof row.id === 'string' && !combined.has(row.id)) combined.set(row.id, {
          id: row.id, transferNumber: row.transferNumber || 'Pending synchronization', division: row.division || entity.divisionId,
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

  function changeDivision(nextDivision: string) {
    const available = locations.filter(location => location.divisionIds.includes(nextDivision));
    setDivisionId(nextDivision); setSourceLocationId(available[0]?.id || ''); setDestinationLocationId(available.find(row => row.id !== available[0]?.id)?.id || '');
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); setBusy(true); setError(''); setNotice('');
    try {
      if (!product || !sourceLocation || !destinationLocation) throw new Error('Choose a product and two locations in the selected division.');
      if (sourceLocationId === destinationLocationId) throw new Error('Choose two different locations.');
      const quantity = new Decimal(amount);
      if (!quantity.isFinite() || quantity.lte(0) || quantity.decimalPlaces() > product.precision) throw new Error(`Enter a positive quantity using up to ${product.precision} decimal places.`);
      const transferId = crypto.randomUUID();
      const record = { transferId, divisionId, sourceLocationId, destinationLocationId, productId, quantity: quantity.toFixed(product.precision), originMode: navigator.onLine ? 'online' : 'offline', notes: '' };

      const saveOffline = async () => {
        const localRow: TransferRow = {
          id: transferId, transferNumber: 'Pending synchronization', division: divisions.find(row => row.id === divisionId)?.name || divisionId,
          sourceLocationName: sourceLocation.name, destinationLocationName: destinationLocation.name, productName: product.name, sku: product.sku,
          quantity: record.quantity, unitName: product.unitName, totalCost: '—', occurredAt: new Date().toISOString(), status: 'pending-sync'
        };
        await commitOfflineOperation({
          operation: { operationId: transferId, createdByUserId: userId, schemaVersion: 1, kind: 'inventory.transfer', divisionId, payload: { recordId: transferId, record } },
          projections: [{ collection: 'inventory_transfers', id: transferId, divisionId, data: localRow as unknown as Record<string, unknown>, serverRevision: 0, updatedAt: 0 }]
        });
        window.dispatchEvent(new CustomEvent('bw-local-data-updated'));
        window.dispatchEvent(new CustomEvent('bw-outbox-pending'));
        if (navigator.onLine) await syncPendingOperations(userId);
        const queued = await getLocalDatabase().outbox.get(transferId);
        setAmount('1');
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
      setAmount('1'); setNotice(`Transfer ${result.transfer?.transferNumber || ''} completed · value LKR ${result.transfer?.totalCost || '0.00'}.`); router.refresh();
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'Transfer could not be saved.'); }
    finally { setBusy(false); }
  }

  return <>
    <section className="form-panel">
      <div className="form-panel-head"><div><h3>Move stock between locations</h3><p>Transfer preserves the source weighted-average cost. Both location balances and movement records commit together.</p>{notice && <p className="sync-notice" role="status">{notice}</p>}</div></div>
      <form className="entity-form transfer-form" onSubmit={submit}>
        <label>Division<select value={divisionId} onChange={event => changeDivision(event.target.value)}>{divisions.map(row => <option value={row.id} key={row.id}>{row.name}</option>)}</select></label>
        <label>From location<select value={sourceLocationId} onChange={event => setSourceLocationId(event.target.value)} required>{locationsForDivision.map(row => <option value={row.id} key={row.id}>{row.name}</option>)}</select></label>
        <label>To location<select value={destinationLocationId} onChange={event => setDestinationLocationId(event.target.value)} required>{locationsForDivision.map(row => <option value={row.id} key={row.id}>{row.name}</option>)}</select></label>
        <label>Product<select value={productId} onChange={event => setProductId(event.target.value)} required>{products.map(row => <option value={row.id} key={row.id}>{row.name} · {row.sku}</option>)}</select></label>
        <label>Quantity ({product?.unitName || 'unit'})<input type="number" min="0" step={product?.precision === 0 ? '1' : product?.precision === 1 ? '0.1' : product?.precision === 2 ? '0.01' : '0.001'} value={amount} onChange={event => setAmount(event.target.value)} required /></label>
        <div className="full-field transfer-availability">Available at source: <b>{sourceAvailable.toFixed(product?.precision ?? 3)} {product?.unitName || ''}</b></div>
        {error && <p className="form-error full-field" role="alert">{error}</p>}
        <div className="full-field transfer-actions"><p>Offline transfers stay pending and do not reserve stock. The server rechecks available stock before moving it.</p><button className="form-submit" disabled={busy || !products.length || locationsForDivision.length < 2}>{busy ? 'Moving…' : 'Transfer stock'}</button></div>
      </form>
    </section>
    <div className="table-wrap"><table><thead><tr><th>Transfer</th><th>Product</th><th>From</th><th>To</th><th>Quantity</th><th>Value</th><th>Status</th></tr></thead><tbody>{rows.map(row => <tr key={row.id}><td><b>{row.transferNumber}</b><small>{row.occurredAt ? new Date(row.occurredAt).toLocaleDateString('en-LK') : ''}</small></td><td><b>{row.productName}</b><small>{row.sku}</small></td><td>{row.sourceLocationName}</td><td>{row.destinationLocationName}</td><td>{row.quantity} {row.unitName}</td><td>{row.totalCost === '—' ? '—' : `LKR ${row.totalCost}`}</td><td>{row.status === 'pending-sync' ? 'Pending synchronization' : row.status}</td></tr>)}</tbody></table>{rows.length === 0 && <p className="table-empty">No stock transfers yet.</p>}</div>
  </>;
}
