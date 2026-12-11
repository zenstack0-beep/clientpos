'use client';

import Decimal from 'decimal.js';
import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { useRouter } from 'next/navigation';
import { commitOfflineOperation } from '@/lib/offline/outbox';
import { getLocalDatabase } from '@/lib/offline/database';
import { cashSessionDeviceHeaders, syncPendingOperations } from '@/lib/offline/sync-client';
import { filterPosProducts, matchScannedProduct } from '@/lib/shop/pos-search';

type Product = { id: string; name: string; sku: string; barcode?: string; category: string; type: string; unitId: string; unitName: string; retailPrice: string; wholesalePrice?: string; trackStock: boolean; available: string };
type Customer = { id: string; name: string; companyName: string; type: string; creditLimit: string; advance: string };
type CartLine = { productId: string; quantity: string; discountAmount: string };
type PaymentLine = { method: 'cash' | 'card' | 'bank_transfer' | 'customer_advance'; amount: string };
type Props = { products: Product[]; customers: Customer[]; cashSession: { id: string; registerName: string } | null; userId: string; canDiscount: boolean; canCredit: boolean };

const paymentNames = { cash: 'Cash', card: 'Card terminal', bank_transfer: 'Bank transfer', customer_advance: 'Customer advance' };
const displayMoney = (value: Decimal) => `LKR ${value.toDecimalPlaces(2, Decimal.ROUND_HALF_UP).toFixed(2)}`;
const safeDecimal = (value: string) => { try { return new Decimal(value || '0'); } catch { return new Decimal(0); } };

export function PosWorkspace({ products, customers, cashSession, userId, canDiscount, canCredit }: Props) {
  const router = useRouter();
  const searchRef = useRef<HTMLInputElement>(null), customerRef = useRef<HTMLSelectElement>(null), checkoutRef = useRef<HTMLFormElement>(null);
  const [search, setSearch] = useState(''), [category, setCategory] = useState(''), [customerId, setCustomerId] = useState('');
  const [cart, setCart] = useState<CartLine[]>([]), [discount, setDiscount] = useState('0.00');
  const [payments, setPayments] = useState<PaymentLine[]>([{ method: 'cash', amount: '0.00' }]);
  const [notice, setNotice] = useState(''), [error, setError] = useState(''), [busy, setBusy] = useState(false);
  const selectedCustomer = customers.find(customer => customer.id === customerId);
  const categories = useMemo(() => [...new Set(products.map(product => product.category || 'Uncategorized'))].sort((left, right) => left.localeCompare(right)), [products]);
  const filteredProducts = useMemo(() => filterPosProducts(products, search, category).slice(0, 40), [products, search, category]);
  const lineItems = useMemo(() => cart.map(line => {
    const product = products.find(row => row.id === line.productId)!;
    const price = selectedCustomer?.type === 'wholesale' ? product.wholesalePrice || product.retailPrice : product.retailPrice;
    const amount = safeDecimal(price).times(safeDecimal(line.quantity));
    return { ...line, product, price, amount };
  }), [cart, products, selectedCustomer?.type]);
  const subtotal = lineItems.reduce((sum, line) => sum.plus(line.amount), new Decimal(0));
  const total = Decimal.max(0, subtotal.minus(safeDecimal(discount)));
  const paid = payments.reduce((sum, payment) => sum.plus(safeDecimal(payment.amount)), new Decimal(0));
  const due = Decimal.max(0, total.minus(paid));

  useEffect(() => {
    function handleShortcut(event: KeyboardEvent) {
      const target = event.target;
      const typing = target instanceof HTMLElement && (target.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName));
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault(); searchRef.current?.focus(); searchRef.current?.select(); return;
      }
      if (event.key === '/' && !typing) {
        event.preventDefault(); searchRef.current?.focus(); return;
      }
      if (event.key === 'F2') {
        event.preventDefault(); customerRef.current?.focus(); return;
      }
      if ((event.metaKey || event.ctrlKey) && event.key === 'Enter') {
        event.preventDefault(); checkoutRef.current?.requestSubmit();
      }
    }
    window.addEventListener('keydown', handleShortcut);
    return () => window.removeEventListener('keydown', handleShortcut);
  }, []);

  function addProduct(product: Product) {
    setCart(current => {
      const found = current.find(line => line.productId === product.id);
      if (found) return current.map(line => line.productId === product.id ? { ...line, quantity: safeDecimal(line.quantity).plus(1).toString() } : line);
      return [...current, { productId: product.id, quantity: '1', discountAmount: '0.00' }];
    });
    setNotice(''); setError('');
  }

  function updatePayment(index: number, update: Partial<PaymentLine>) {
    setPayments(current => current.map((payment, row) => row === index ? { ...payment, ...update } : payment));
  }

  async function saveOffline(sale: Record<string, unknown>) {
    const saleId = String(sale.saleId);
    await commitOfflineOperation({
      operation: { operationId: saleId, createdByUserId: userId, schemaVersion: 1, kind: 'sale.create', divisionId: String(sale.divisionId), payload: { recordId: saleId, record: sale } },
      projections: [{ collection: 'sales', id: saleId, divisionId: String(sale.divisionId), data: { id: saleId, totalAmount: total.toFixed(2), dueAmount: due.toFixed(2), customerName: selectedCustomer?.name || 'Walk-in customer', status: 'pending-sync', occurredAt: new Date().toISOString() }, serverRevision: 0, updatedAt: 0 }]
    });
    window.dispatchEvent(new CustomEvent('bw-local-data-updated'));
    window.dispatchEvent(new CustomEvent('bw-outbox-pending'));
    if (navigator.onLine) await syncPendingOperations(userId);
    const queued = await getLocalDatabase().outbox.get(saleId);
    setCart([]); setDiscount('0.00'); setPayments([{ method: 'cash', amount: '0.00' }]);
    if (queued?.status === 'conflict' || queued?.status === 'rejected') {
      setNotice(`Saved on this device; review required before it can be posted: ${queued.lastError || 'the server needs more information.'}`);
    } else if (queued) {
      setNotice('Sale saved on this device as pending. Stock and the final invoice number are confirmed when it synchronizes.');
    } else {
      setNotice('Sale synchronized successfully.');
      router.refresh();
    }
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); setBusy(true); setError(''); setNotice('');
    try {
      if (!cart.length) throw new Error('Add at least one product to the bill.');
      if (payments.some(payment => payment.method === 'cash' && safeDecimal(payment.amount).gt(0)) && !cashSession) throw new Error('Open a cash register session before accepting cash.');
      const saleId = crypto.randomUUID();
      const sale = {
        saleId, ...(cashSession ? { cashSessionId: cashSession.id } : {}), divisionId: 'aquarium-shop', locationId: 'aquarium-shop', customerId: customerId || undefined,
        items: lineItems.map(line => ({ productId: line.productId, quantity: line.quantity, discountAmount: line.discountAmount })),
        invoiceDiscount: canDiscount ? discount : '0.00',
        payments: payments.filter(payment => safeDecimal(payment.amount).gt(0)),
        originMode: navigator.onLine ? 'online' : 'offline', notes: ''
      };

      if (!navigator.onLine) { await saveOffline(sale); return; }
      let response: Response;
      try {
        response = await fetch('/api/sales', { method: 'POST', headers: { 'Content-Type': 'application/json', ...(sale.cashSessionId ? cashSessionDeviceHeaders(userId) : {}) }, credentials: 'same-origin', body: JSON.stringify(sale) });
      } catch {
        await saveOffline(sale);
        return;
      }
      const result = await response.json() as { sale?: { invoiceNumber: string; totalAmount: string; dueAmount: string }; error?: string };
      if (!response.ok) {
        if (response.status >= 500) { await saveOffline(sale); return; }
        throw new Error(result.error || 'Sale could not be completed.');
      }
      setNotice(`Invoice ${result.sale?.invoiceNumber || ''} saved · ${displayMoney(safeDecimal(result.sale?.totalAmount || total.toFixed(2)))}${safeDecimal(result.sale?.dueAmount || '0').gt(0) ? ` · balance ${displayMoney(safeDecimal(result.sale?.dueAmount || '0'))}` : ''}`);
      setCart([]); setDiscount('0.00'); setPayments([{ method: 'cash', amount: '0.00' }]);
      router.refresh();
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'Sale could not be saved.'); }
    finally { setBusy(false); }
  }

  return <div className="pos-layout">
    <section className="pos-products">
      <div className="pos-section-head"><div><p className="eyebrow">AQUARIUM SHOP</p><h2>Products</h2></div><span className="pos-stock-label">Main shop stock</span></div>
      <label className="pos-search">Search by name, SKU or barcode<input ref={searchRef} value={search} onChange={event => setSearch(event.target.value)} onKeyDown={event => {
        if (event.key !== 'Enter') return;
        const scanned = matchScannedProduct(products, search);
        if (!scanned) return;
        event.preventDefault(); addProduct(scanned); setSearch(''); setNotice(`${scanned.name} added by scan.`);
      }} autoFocus placeholder="Type to search or scan a barcode" /><small>Shortcuts: / or Ctrl/⌘+K search · F2 customer · Ctrl/⌘+Enter complete</small></label>
      {categories.length > 1 && <label className="pos-category-filter">Category<select value={category} onChange={event => setCategory(event.target.value)}><option value="">All categories</option>{categories.map(value => <option key={value} value={value}>{value}</option>)}</select></label>}
      <div className="pos-product-grid">{filteredProducts.map(product => <button type="button" className="pos-product-card" key={product.id} onClick={() => addProduct(product)}><b>{product.name}</b><small>{product.sku} · {product.unitName}</small><strong>{displayMoney(safeDecimal(selectedCustomer?.type === 'wholesale' ? product.wholesalePrice || product.retailPrice : product.retailPrice))}</strong><small>{product.trackStock ? `${product.available} available` : 'Non-stock item'}</small></button>)}</div>
      {filteredProducts.length === 0 && <p className="table-empty">No matching products.</p>}
    </section>
    <section className="pos-checkout">
      <div className="pos-section-head"><div><p className="eyebrow">CURRENT BILL</p><h2>New sale</h2></div><span className="pos-lines-count">{cart.length} item types</span></div>
      <p className="pos-hint">{cashSession ? `Cash drawer: ${cashSession.registerName}` : <>Cash tender needs an open drawer session. <a href="/dashboard/cash-registers">Open cash registers</a></>}</p>
      <label className="pos-customer">Customer<select ref={customerRef} value={customerId} onChange={event => { const id = event.target.value; setCustomerId(id); if (!customers.find(customer => customer.id === id)?.advance || safeDecimal(customers.find(customer => customer.id === id)?.advance || '0').lte(0)) setPayments(current => current.map(payment => payment.method === 'customer_advance' ? { ...payment, method: 'cash' } : payment)); }}><option value="">Walk-in customer</option>{customers.map(customer => <option key={customer.id} value={customer.id}>{customer.companyName ? `${customer.companyName} · ` : ''}{customer.name} ({customer.type}){safeDecimal(customer.advance).gt(0) ? ` · advance LKR ${customer.advance}` : ''}</option>)}</select></label>
      <div className="pos-cart">{lineItems.map(line => <article className="pos-cart-line" key={line.productId}><div className="pos-cart-heading"><div><b>{line.product.name}</b><small>{line.product.sku} · {displayMoney(safeDecimal(line.price))} / {line.product.unitName}</small></div><button type="button" className="text-button" aria-label={`Remove ${line.product.name}`} onClick={() => setCart(current => current.filter(row => row.productId !== line.productId))}>Remove</button></div><div className="pos-cart-controls"><label>Qty<input aria-label={`${line.product.name} quantity`} type="number" min="0.001" step="0.001" value={line.quantity} onChange={event => setCart(current => current.map(row => row.productId === line.productId ? { ...row, quantity: event.target.value } : row))}/></label><strong>{displayMoney(line.amount)}</strong></div></article>)}{!cart.length && <p className="pos-empty">Select products to start a bill.</p>}</div>
      {canDiscount && <label className="pos-discount">Invoice discount<input type="number" min="0" step="0.01" value={discount} onChange={event => setDiscount(event.target.value)} /></label>}
      <div className="pos-totals"><div><span>Subtotal</span><b>{displayMoney(subtotal)}</b></div>{canDiscount && <div><span>Discount</span><b>− {displayMoney(safeDecimal(discount))}</b></div>}<div className="pos-total"><span>Total</span><b>{displayMoney(total)}</b></div></div>
      <form ref={checkoutRef} className="pos-payments" onSubmit={submit}>
        <div className="pos-section-head"><h3>Payment</h3><button type="button" className="text-button" disabled={payments.length >= 3} onClick={() => setPayments(current => [...current, { method: 'card', amount: '0.00' }])}>Add split payment</button></div>
        {payments.map((payment, index) => <div className="pos-payment-row" key={index}><select aria-label={`Payment method ${index + 1}`} value={payment.method} onChange={event => updatePayment(index, { method: event.target.value as PaymentLine['method'] })}><option value="cash">Cash</option><option value="card">Card terminal</option><option value="bank_transfer">Bank transfer</option>{selectedCustomer && safeDecimal(selectedCustomer.advance).gt(0) && <option value="customer_advance">Customer advance · LKR {selectedCustomer.advance}</option>}</select><input aria-label={`Payment amount ${index + 1}`} type="number" min="0" step="0.01" value={payment.amount} onChange={event => updatePayment(index, { amount: event.target.value })}/>{payments.length > 1 && <button className="text-button" type="button" onClick={() => setPayments(current => current.filter((_, row) => row !== index))}>Remove</button>}</div>)}
        <div className="pos-balance"><span>{due.gt(0) ? 'Balance due' : 'Change'}</span><b>{displayMoney(due.gt(0) ? due : paid.minus(total))}</b></div>
        {due.gt(0) && (!customerId || !canCredit) && <p className="pos-hint">A customer and credit permission are required to leave a balance.</p>}
        {payments.some(payment => (payment.method === 'card' || payment.method === 'bank_transfer') && safeDecimal(payment.amount).gt(0)) && <p className="pos-hint">Card and bank payments are recorded as unverified declarations; no card details are stored.</p>}
        {error && <p className="form-error" role="alert">{error}</p>}{notice && <p className="sync-notice" role="status">{notice}</p>}
        <button className="primary-link form-submit" disabled={busy || !cart.length}>{busy ? 'Saving sale…' : 'Complete sale'}</button>
      </form>
    </section>
  </div>;
}
