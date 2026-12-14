'use client';

import Decimal from 'decimal.js';
import styles from './purchase-layout.module.css';
import { useState, type FormEvent } from 'react';
import { useRouter } from 'next/navigation';
import { commitOfflineOperation } from '@/lib/offline/outbox';
import { getLocalDatabase } from '@/lib/offline/database';
import { cashSessionDeviceHeaders, syncPendingOperations } from '@/lib/offline/sync-client';

type Product = { id: string; name: string; sku: string; unitId: string; unitName: string; latestCost: string };
type Supplier = { id: string; name: string; advance: string };
type Location = { id: string; name: string; divisionIds: string[] };
type PurchaseLine = { productId: string; quantity: string; unitCost: string; distribute?: Partial<Record<string, string>> };
type PurchasePayment = { method: 'cash' | 'bank_transfer' | 'supplier_advance'; amount: string };
type Props = { products: Product[]; suppliers: Supplier[]; locations: Location[]; userId: string; activeCashSession?: { id: string; divisionId: string } };
const divisions = [{ id: 'aquarium-shop', name: 'Aquarium Shop' }, { id: 'fish-farm', name: 'Fish Farm' }, { id: 'aquarium-service', name: 'Aquarium Service' }];
const safeDecimal = (value: string) => { try { return new Decimal(value || '0'); } catch { return new Decimal(0); } };

export function PurchaseForm({ products, suppliers, locations, userId, activeCashSession }: Props) {
  const router = useRouter();
  const [open, setOpen] = useState(false), [supplierId, setSupplierId] = useState(''), [selectedDivisionId, setSelectedDivisionId] = useState('');
  const [locationId, setLocationId] = useState(() => locations.some(location => location.id === 'main-warehouse') ? 'main-warehouse' : ''), [invoice, setInvoice] = useState('');
  const [lines, setLines] = useState<PurchaseLine[]>([]), [freight, setFreight] = useState('0.00'), [otherCost, setOtherCost] = useState('0.00'), [discount, setDiscount] = useState('0.00');
  const [payments, setPayments] = useState<PurchasePayment[]>([{ method: 'cash', amount: '0.00' }]);
  const [error, setError] = useState(''), [notice, setNotice] = useState(''), [busy, setBusy] = useState(false);
  const availableLocations = locations.filter(location => divisions.some(division => location.divisionIds.includes(division.id)));
  const receiveLocation = availableLocations.find(location => location.id === locationId);
  const eligibleDivisions = divisions.filter(division => receiveLocation?.divisionIds.includes(division.id));
  const divisionId = eligibleDivisions.length === 1 ? eligibleDivisions[0].id
    : (eligibleDivisions.some(division => division.id === selectedDivisionId) ? selectedDivisionId : '');
  const estimate = lines.reduce((sum, line) => sum.plus(safeDecimal(line.quantity).mul(safeDecimal(line.unitCost))), new Decimal(0))
    .plus(safeDecimal(freight)).plus(safeDecimal(otherCost)).minus(safeDecimal(discount)).toDecimalPlaces(2, Decimal.ROUND_HALF_UP);
  const cashPaymentTotal = payments.filter(payment => payment.method === 'cash').reduce((sum, payment) => sum.plus(safeDecimal(payment.amount)), new Decimal(0));
  const cashSessionMatchesDivision = activeCashSession?.divisionId === divisionId;

  function addLine() { const first = products[0]; if (!first) return; setLines(current => [...current, { productId: first.id, quantity: '1', unitCost: first.latestCost }]); }
  function changeLine(index: number, update: Partial<PurchaseLine>) {
    setLines(current => current.map((line, row) => row === index ? { ...line, ...update } : line));
  }
  function changeProduct(index: number, productId: string) {
    const product = products.find(row => row.id === productId);
    if (product) changeLine(index, { productId, unitCost: product.latestCost });
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); setBusy(true); setError(''); setNotice('');
    try {
      if (!suppliers.length) throw new Error('Add a supplier before recording a purchase.');
      if (!receiveLocation || !divisionId) throw new Error('Choose a receiving location and, for a shared location, a purchase division.');
      if (!lines.length) throw new Error('Add at least one product line.');
      if (cashPaymentTotal.gt(0) && !cashSessionMatchesDivision) throw new Error(`Open a ${divisions.find(division => division.id === divisionId)?.name || 'matching'} cash register session before paying cash for this purchase.`);
      const items = lines.map(({ distribute, ...line }) => {
        const allocations = locationId === 'main-warehouse' ? Object.entries(distribute ?? {}).filter(([, value]) => safeDecimal(value || '').gt(0)).map(([locationId, value]) => ({ locationId, quantity: value! })) : [];
        if (allocations.reduce((sum, allocation) => sum.plus(safeDecimal(allocation.quantity)), new Decimal(0)).gt(safeDecimal(line.quantity))) throw new Error('Allocated quantities cannot exceed the received quantity.');
        return { ...line, ...(allocations.length ? { allocations } : {}) };
      });
      const purchaseId = crypto.randomUUID();
      const record = {
        purchaseId, supplierId, supplierInvoiceNumber: invoice, divisionId, locationId,
        items, freightCost: freight, otherLandedCost: otherCost, invoiceDiscount: discount,
        ...(cashPaymentTotal.gt(0) && activeCashSession ? { cashSessionId: activeCashSession.id } : {}),
        payments: payments.filter(payment => Number(payment.amount) > 0), originMode: navigator.onLine ? 'online' : 'offline', notes: ''
      };
      if (!record.supplierId || !record.supplierInvoiceNumber.trim()) throw new Error('Choose a supplier and enter its invoice number.');

      const saveOffline = async () => {
        await commitOfflineOperation({
          operation: { operationId: purchaseId, createdByUserId: userId, schemaVersion: 1, kind: 'purchase.create', divisionId, payload: { recordId: purchaseId, record } },
          projections: [{ collection: 'purchases', id: purchaseId, divisionId, data: { id: purchaseId, locationId, supplierName: suppliers.find(row => row.id === supplierId)?.name || '', supplierInvoiceNumber: invoice, division: divisions.find(row => row.id === divisionId)?.name || divisionId, occurredAt: new Date().toISOString(), status: 'pending-sync' }, serverRevision: 0, updatedAt: 0 }]
        });
        window.dispatchEvent(new CustomEvent('bw-local-data-updated'));
        window.dispatchEvent(new CustomEvent('bw-outbox-pending'));
        if (navigator.onLine) await syncPendingOperations(userId);
        const queued = await getLocalDatabase().outbox.get(purchaseId);
        setLines([]); setInvoice(''); setPayments([{ method: 'cash', amount: '0.00' }]);
        if (queued?.status === 'conflict' || queued?.status === 'rejected') setNotice(`Saved on this device; review required before stock can be received: ${queued.lastError || 'the server needs more information.'}`);
        else setNotice(queued ? 'Purchase saved on this device as pending. Stock and supplier balances update after synchronization.' : 'Purchase synchronized and stock received.');
        if (!queued) router.refresh();
      };

      if (!navigator.onLine) { await saveOffline(); return; }
      let response: Response;
      try { response = await fetch('/api/purchases', { method: 'POST', headers: { 'Content-Type': 'application/json', ...(record.cashSessionId ? cashSessionDeviceHeaders(userId) : {}) }, credentials: 'same-origin', body: JSON.stringify(record) }); }
      catch { await saveOffline(); return; }
      const result = await response.json() as { purchase?: { purchaseNumber: string; totalAmount: string; dueAmount: string }; error?: string };
      if (!response.ok) {
        if (response.status >= 500) { await saveOffline(); return; }
        throw new Error(result.error || 'Purchase could not be saved.');
      }
      setLines([]); setInvoice(''); setPayments([{ method: 'cash', amount: '0.00' }]);
      setNotice(`Goods received as ${result.purchase?.purchaseNumber || 'purchase'} · total LKR ${result.purchase?.totalAmount || ''}${Number(result.purchase?.dueAmount || 0) > 0 ? ` · supplier balance LKR ${result.purchase?.dueAmount}` : ''}`);
      router.refresh();
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'Purchase could not be saved.'); }
    finally { setBusy(false); }
  }

  return <section>
    <header className={styles.header}><h1>{open ? 'New purchase / receive stock' : 'Purchases & Goods Receiving'}</h1>
      <button type="button" className={open ? 'outline-button' : 'primary-link'} onClick={() => setOpen(!open)}>{open ? 'Close' : '+ New purchase / receive stock'}</button>
    </header>
    {notice && <p className="sync-notice" role="status">{notice}</p>}
    {open && <form className={`purchase-form form-panel ${styles.purchaseForm}`} onSubmit={submit}>
    <div className="purchase-fields"><label>Supplier<select value={supplierId} onChange={event => { const id = event.target.value; setSupplierId(id); if (!safeDecimal(suppliers.find(supplier => supplier.id === id)?.advance || '0').gt(0)) setPayments(current => current.map(payment => payment.method === 'supplier_advance' ? { ...payment, method: 'cash' } : payment)); }} required><option value="">Select supplier</option>{suppliers.map(supplier => <option key={supplier.id} value={supplier.id}>{supplier.name}{safeDecimal(supplier.advance).gt(0) ? ` · advance LKR ${supplier.advance}` : ''}</option>)}</select></label><label>Supplier invoice<input value={invoice} onChange={event => setInvoice(event.target.value)} required maxLength={80}/></label><label>Receive into<select value={locationId} onChange={event => { setLocationId(event.target.value); setSelectedDivisionId(''); }} required><option value="">Select receiving location</option>{availableLocations.map(location => <option key={location.id} value={location.id}>{location.name}</option>)}</select></label>{eligibleDivisions.length > 1 && <label>Record purchase under<select aria-describedby="purchase-division-help" value={selectedDivisionId} onChange={event => setSelectedDivisionId(event.target.value)} required><option value="">Select division</option>{eligibleDivisions.map(division => <option key={division.id} value={division.id}>{division.name}</option>)}</select></label>}</div>
    {eligibleDivisions.length > 1 && <p id="purchase-division-help" className="purchase-hint">This is a shared location. Choose which division records the supplier invoice and any payment.{locationId === 'main-warehouse' && ' Stock can still be split between locations below.'}</p>}
    <div className="purchase-lines-head"><h4>Items received</h4><button className="outline-button" type="button" disabled={!products.length} onClick={addLine}>Add item</button></div>
    {lines.map((line, index) => <div key={index}><div className="purchase-line"><select aria-label={`Product ${index + 1}`} value={line.productId} onChange={event => changeProduct(index, event.target.value)}>{products.map(product => <option key={product.id} value={product.id}>{product.name} · {product.sku}</option>)}</select><input aria-label={`Quantity ${index + 1}`} type="number" min="0.001" step="0.001" value={line.quantity} onChange={event => changeLine(index, { quantity: event.target.value })}/><input aria-label={`Unit cost ${index + 1}`} type="number" min="0" step="0.01" value={line.unitCost} onChange={event => changeLine(index, { unitCost: event.target.value })}/><button type="button" className="text-button" onClick={() => setLines(current => current.filter((_, row) => row !== index))}>Remove</button></div>
      {locationId === 'main-warehouse' && <fieldset className="purchase-fields">
        <legend>Distribute item {index + 1} (optional)</legend>
        {divisions.filter(place => locations.some(location => location.id === place.id)).map(place => <label key={place.id}>{place.name}<input aria-label={`${place.name} quantity for item ${index + 1}`} type="number" min="0" step="0.001" value={line.distribute?.[place.id] ?? ''} placeholder="0" onChange={event => changeLine(index, { distribute: { ...line.distribute, [place.id]: event.target.value } })}/></label>)}
        <label>Main Warehouse remainder<output>{safeDecimal(line.quantity).minus(Object.values(line.distribute ?? {}).reduce((sum, value) => sum.plus(safeDecimal(value || '')), new Decimal(0))).toString()}</output></label>
      </fieldset>}
    </div>)}
    <div className="purchase-fields purchase-costs"><label>Freight cost<input type="number" min="0" step="0.01" value={freight} onChange={event => setFreight(event.target.value)}/></label><label>Other landed costs<input type="number" min="0" step="0.01" value={otherCost} onChange={event => setOtherCost(event.target.value)}/></label><label>Invoice discount<input type="number" min="0" step="0.01" value={discount} onChange={event => setDiscount(event.target.value)}/></label></div>
    <div className="purchase-estimate"><span>Estimated goods value after landed costs and discount</span><b>LKR {estimate.toFixed(2)}</b></div>
    <div className="purchase-lines-head"><h4>Payments</h4><button type="button" className="text-button" disabled={payments.length >= 3} onClick={() => setPayments(current => [...current, { method: 'bank_transfer', amount: '0.00' }])}>Add split payment</button></div>
    {payments.map((payment, index) => <div className="purchase-line purchase-payment" key={index}><select aria-label={`Payment method ${index + 1}`} value={payment.method} onChange={event => setPayments(current => current.map((row, i) => i === index ? { ...row, method: event.target.value as PurchasePayment['method'] } : row))}><option value="cash">Cash</option><option value="bank_transfer">Bank transfer</option>{safeDecimal(suppliers.find(supplier => supplier.id === supplierId)?.advance || '0').gt(0) && <option value="supplier_advance">Supplier advance · LKR {suppliers.find(supplier => supplier.id === supplierId)?.advance}</option>}</select><input aria-label={`Payment amount ${index + 1}`} type="number" min="0" step="0.01" value={payment.amount} onChange={event => setPayments(current => current.map((row, i) => i === index ? { ...row, amount: event.target.value } : row))}/>{payments.length > 1 && <button type="button" className="text-button" onClick={() => setPayments(current => current.filter((_, row) => row !== index))}>Remove</button>}</div>)}
    {cashPaymentTotal.gt(0) && divisionId && <p className={cashSessionMatchesDivision ? 'purchase-hint' : 'form-error'} role={cashSessionMatchesDivision ? undefined : 'alert'}>{cashSessionMatchesDivision ? `Cash payments of LKR ${cashPaymentTotal.toFixed(2)} will be recorded against your ${divisions.find(division => division.id === divisionId)?.name} drawer session.` : `Open a ${divisions.find(division => division.id === divisionId)?.name} cash register session before recording this cash payment.`}</p>}
    <p className="purchase-hint">Any unpaid balance is posted to supplier payables. Landed costs are included in inventory costing; selling prices are not changed.</p>
    {error && <p className="form-error" role="alert">{error}</p>}<button className="primary-link form-submit" disabled={busy || !products.length || !suppliers.length}>{busy ? 'Receiving…' : 'Receive goods'}</button>
  </form>}</section>;
}
