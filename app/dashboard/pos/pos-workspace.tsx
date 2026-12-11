'use client';

import Decimal from 'decimal.js';
import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { useRouter } from 'next/navigation';
import { commitOfflineOperation } from '@/lib/offline/outbox';
import { getLocalDatabase, prepareUserSync } from '@/lib/offline/database';
import { decryptPayload } from '@/lib/offline/crypto';
import { cashSessionDeviceHeaders, syncPendingOperations } from '@/lib/offline/sync-client';
import { filterPosProducts, matchScannedProduct } from '@/lib/shop/pos-search';

type Product = { id: string; name: string; sku: string; barcode?: string; category: string; type: string; unitId: string; unitName: string; retailPrice: string; wholesalePrice?: string; trackStock: boolean; available: string; syncState?: 'pending' };
type Customer = { id: string; phone?: string; name: string; companyName: string; type: string; creditLimit: string; advance: string };
type CartLine = { productId: string; quantity: string; discountAmount: string };
type PaymentLine = { method: 'cash' | 'card' | 'bank_transfer' | 'customer_advance'; amount: string };
type Props = { products: Product[]; customers: Customer[]; units?: Array<{ id: string; name: string; precision?: number }>; role: string; cashSession: { id: string; registerName: string } | null; userId: string; canDiscount: boolean; canCredit: boolean };

const paymentNames = { cash: 'Cash', card: 'Card terminal', bank_transfer: 'Bank transfer', customer_advance: 'Customer advance' };
const displayMoney = (value: Decimal) => `LKR ${value.toDecimalPlaces(2, Decimal.ROUND_HALF_UP).toFixed(2)}`;
const safeDecimal = (value: string) => { try { return new Decimal(value || '0'); } catch { return new Decimal(0); } };

export function PosWorkspace({ products: serverProducts, customers: serverCustomers, units = [], role, cashSession, userId, canDiscount, canCredit }: Props) {
  const router = useRouter();
  const searchRef = useRef<HTMLInputElement>(null), customerRef = useRef<HTMLInputElement>(null), checkoutRef = useRef<HTMLFormElement>(null);
  const [products, setProducts] = useState(serverProducts), [customers, setCustomers] = useState(serverCustomers);
  const [search, setSearch] = useState(''), [category, setCategory] = useState(''), [customerId, setCustomerId] = useState('');
  const [cart, setCart] = useState<CartLine[]>([]), [discount, setDiscount] = useState('0.00');
  const [payments, setPayments] = useState<PaymentLine[]>([{ method: cashSession ? 'cash' : 'bank_transfer', amount: '0.00' }]);
  const [notice, setNotice] = useState(''), [error, setError] = useState(''), [busy, setBusy] = useState(false);
  const selectedCustomer = customers.find(customer => customer.id === customerId);
  const [customerQuery, setCustomerQuery] = useState(''), [customerOpen, setCustomerOpen] = useState(false), [registering, setRegistering] = useState(false);
  const [newName, setNewName] = useState(''), [newType, setNewType] = useState<'retail' | 'wholesale'>('retail'), [customerBusy, setCustomerBusy] = useState(false), [customerError, setCustomerError] = useState('');
  const queryDigits = customerQuery.replace(/\D/g, '');
  const customerMatches = useMemo(() => {
    const text = customerQuery.trim().toLowerCase();
    if (!text) return customers.slice(0, 8);
    const digits = text.replace(/\D/g, '');
    const phoneSearch = digits.length > 0 && /^[\d\s+()-]+$/.test(text);
    return customers.filter(customer => phoneSearch ? String(customer.phone || '').replace(/\D/g, '').includes(digits) : `${customer.name} ${customer.companyName} ${customer.phone || ''}`.toLowerCase().includes(text)).slice(0, 8);
  }, [customers, customerQuery]);
  const exactPhoneMatch = queryDigits.length >= 7 ? customers.find(customer => String(customer.phone || '').replace(/\D/g, '') === queryDigits) : undefined;
  function chooseCustomer(id: string) {
    setCustomerId(id); setCustomerOpen(false); setRegistering(false); setCustomerQuery(''); setCustomerError('');
    const chosen = customers.find(customer => customer.id === id);
    if (!chosen?.advance || safeDecimal(chosen.advance).lte(0)) setPayments(current => current.map(payment => payment.method === 'customer_advance' ? { ...payment, method: 'cash' } : payment));
  }
  async function registerCustomer() {
    setCustomerError('');
    const name = newName.trim(), phone = customerQuery.trim();
    if (!name) { setCustomerError('Enter the customer name.'); return; }
    if (queryDigits.length < 7) { setCustomerError('Enter a valid phone number (at least 7 digits).'); return; }
    if (exactPhoneMatch) { chooseCustomer(exactPhoneMatch.id); setNewName(''); return; }
    setCustomerBusy(true);
    const recordId = crypto.randomUUID(), operationId = crypto.randomUUID();
    const record = { name, phone, email: '', type: newType, creditLimit: '0.00', address: '' };
    try {
      await commitOfflineOperation({
        operation: { operationId, createdByUserId: userId, schemaVersion: 1, kind: 'customer.create', divisionId: 'aquarium-shop', payload: { recordId, record } },
        projections: [{ collection: 'customers', id: recordId, divisionId: 'aquarium-shop', data: { id: recordId, ...record }, serverRevision: 0, updatedAt: 0 }]
      });
      window.dispatchEvent(new CustomEvent('bw-local-data-updated'));
      window.dispatchEvent(new CustomEvent('bw-outbox-pending'));
      if (navigator.onLine) await syncPendingOperations(userId);
      const pending = await getLocalDatabase().outbox.get(operationId);
      if (pending?.status === 'conflict' || pending?.status === 'rejected') throw new Error(`Saved on this device, but sync needs attention: ${pending.lastError || 'resolve this record before syncing.'}`);
      setCustomers(current => [...current.filter(customer => customer.id !== recordId), { id: recordId, name, phone, companyName: '', type: newType, creditLimit: '0.00', advance: '0.00' }].sort((left, right) => left.name.localeCompare(right.name)));
      setCustomerId(recordId); setRegistering(false); setCustomerOpen(false); setCustomerQuery(''); setNewName(''); setNewType('retail');
      setNotice(`Customer ${name} registered and selected.`);
    } catch (cause) { setCustomerError(cause instanceof Error ? cause.message : 'Customer could not be registered.'); }
    finally { setCustomerBusy(false); }
  }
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
    let active = true;
    const hydrateLocalCatalogue = async () => {
      try {
        await prepareUserSync(userId, role);
        const database = getLocalDatabase();
        const [productEntities, customerEntities, balanceEntities, stockEntities] = await Promise.all([
          database.scopedEntities.where('[userId+collection]').equals([userId, 'products']).toArray(),
          database.scopedEntities.where('[userId+collection]').equals([userId, 'customers']).toArray(),
          database.scopedEntities.where('[userId+collection]').equals([userId, 'customer_balances']).toArray(),
          database.scopedEntities.where('[userId+collection]').equals([userId, 'stock_balances']).toArray()
        ]);
        const localProducts = await Promise.all(productEntities.map(async entity => ({ entity, data: await decryptPayload<Record<string, unknown>>(entity.encryptedData) })));
        const localCustomers = await Promise.all(customerEntities.map(async entity => ({ entity, data: await decryptPayload<Record<string, unknown>>(entity.encryptedData) })));
        const localBalances = await Promise.all(balanceEntities.map(entity => decryptPayload<Record<string, unknown>>(entity.encryptedData)));
        const localStock = await Promise.all(stockEntities.map(entity => decryptPayload<Record<string, unknown>>(entity.encryptedData)));
        const advances = new Map(localBalances.map(row => [String(row.customerId || ''), String(row.advance || '0.00')]));
        const availableByProduct = new Map<string, Decimal>();
        for (const row of localStock) {
          if (row.locationId !== 'aquarium-shop' || typeof row.productId !== 'string') continue;
          const available = Decimal.max(0, new Decimal(String(row.onHand || '0')).minus(String(row.reserved || '0')).minus(String(row.offlineAllocated || '0')));
          availableByProduct.set(row.productId, available);
        }
        const productMap = new Map(serverProducts.map(product => [product.id, product]));
        for (const { entity, data } of localProducts) {
          if (typeof data.id !== 'string' || typeof data.name !== 'string' || data.active === false) continue;
          const cached: Product = {
            id: data.id, name: data.name, sku: String(data.sku || ''), ...(typeof data.barcode === 'string' && data.barcode ? { barcode: data.barcode } : {}),
            category: String(data.category || 'Uncategorized'), type: String(data.type || 'equipment'), unitId: String(data.unitId || ''),
            unitName: units.find(unit => unit.id === data.unitId)?.name || String(data.unitId || 'unit'),
            retailPrice: String(data.retailPrice || '0.00'), ...(typeof data.wholesalePrice === 'string' ? { wholesalePrice: data.wholesalePrice } : {}),
            trackStock: data.trackStock !== false, available: availableByProduct.get(data.id)?.toFixed(3) || '0.000',
            ...(entity.serverRevision === 0 || entity.updatedAt === 0 ? { syncState: 'pending' } : {})
          };
          const current = productMap.get(cached.id);
          if (!current || entity.serverRevision === 0 || entity.updatedAt === 0) productMap.set(cached.id, cached);
        }
        const customerMap = new Map(serverCustomers.map(customer => [customer.id, customer]));
        for (const { data } of localCustomers) {
          if (typeof data.id !== 'string' || typeof data.name !== 'string' || data.active === false || customerMap.has(data.id)) continue;
          customerMap.set(data.id, {
            id: data.id, name: data.name, companyName: String(data.companyName || ''), type: String(data.type || 'retail'),
            creditLimit: String(data.creditLimit || '0.00'), phone: String(data.phone || ''), advance: advances.get(data.id) || '0.00'
          });
        }
        if (active) {
          setProducts([...productMap.values()].sort((left, right) => left.name.localeCompare(right.name)));
          setCustomers([...customerMap.values()].sort((left, right) => left.name.localeCompare(right.name)));
        }
      } catch {
        if (active) { setProducts(serverProducts); setCustomers(serverCustomers); }
      }
    };
    void hydrateLocalCatalogue();
    window.addEventListener('bw-local-data-updated', hydrateLocalCatalogue);
    return () => { active = false; window.removeEventListener('bw-local-data-updated', hydrateLocalCatalogue); };
  }, [serverProducts, serverCustomers, units, userId, role]);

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
      <div className="pos-product-grid">{filteredProducts.map(product => <button type="button" className="pos-product-card" key={product.id} onClick={() => addProduct(product)}><b>{product.name}{product.syncState === 'pending' && <span className="pos-pending-tag">Pending sync</span>}</b><small>{product.sku} · {product.unitName}</small><strong>{displayMoney(safeDecimal(selectedCustomer?.type === 'wholesale' ? product.wholesalePrice || product.retailPrice : product.retailPrice))}</strong><small>{product.trackStock ? `${product.available} available` : 'Non-stock item'}</small></button>)}</div>
      {filteredProducts.length === 0 && <p className="table-empty">No matching products.</p>}
    </section>
    <section className="pos-checkout">
      <div className="pos-section-head"><div><p className="eyebrow">CURRENT BILL</p><h2>New sale</h2></div><span className="pos-lines-count">{cart.length} item types</span></div>
      <p className="pos-hint">{cashSession ? `Cash drawer: ${cashSession.registerName}` : <>Cash tender needs an open drawer session. <a href="/dashboard/cash-registers">Open cash registers</a></>}</p>
      <div className="pos-customer pos-customer-lookup"><label htmlFor="pos-customer-phone">Customer <small>(search by phone number)</small></label>
        {selectedCustomer ? <div className="pos-customer-chip"><div><b>{selectedCustomer.companyName ? `${selectedCustomer.companyName} · ` : ''}{selectedCustomer.name}</b><small>{selectedCustomer.phone || 'No phone'} · {selectedCustomer.type}{safeDecimal(selectedCustomer.advance).gt(0) ? ` · advance LKR ${selectedCustomer.advance}` : ''}</small></div><button type="button" className="text-button" onClick={() => { chooseCustomer(''); window.setTimeout(() => customerRef.current?.focus(), 0); }}>Change</button></div>
        : <div className="pos-customer-search">
          <input id="pos-customer-phone" ref={customerRef} type="search" inputMode="tel" autoComplete="off" value={customerQuery} placeholder="Walk-in customer · type phone no. or name" onFocus={() => setCustomerOpen(true)} onBlur={() => window.setTimeout(() => setCustomerOpen(false), 150)}
            onChange={event => { setCustomerQuery(event.target.value); setCustomerOpen(true); setRegistering(false); setCustomerError(''); }}
            onKeyDown={event => { if (event.key === 'Enter') { event.preventDefault(); if (customerMatches[0] && customerQuery.trim()) chooseCustomer(customerMatches[0].id); } if (event.key === 'Escape') setCustomerOpen(false); }} />
          {customerOpen && !registering && <div className="pos-customer-results" role="listbox">
            <button type="button" className="pos-customer-option" onMouseDown={event => event.preventDefault()} onClick={() => chooseCustomer('')}><b>Walk-in customer</b><small>No customer record</small></button>
            {customerMatches.map(customer => <button type="button" key={customer.id} className="pos-customer-option" onMouseDown={event => event.preventDefault()} onClick={() => chooseCustomer(customer.id)}><b>{customer.companyName ? `${customer.companyName} · ` : ''}{customer.name}</b><small>{customer.phone || 'No phone'} · {customer.type}{safeDecimal(customer.advance).gt(0) ? ` · advance LKR ${customer.advance}` : ''}</small></button>)}
            {customerQuery.trim() && customerMatches.length === 0 && <p className="pos-customer-none">No customer found{queryDigits.length >= 7 ? ` for ${customerQuery.trim()}` : ''}.</p>}
            {queryDigits.length >= 7 && !exactPhoneMatch && <button type="button" className="pos-customer-option pos-customer-register" onMouseDown={event => event.preventDefault()} onClick={() => { setRegistering(true); setCustomerError(''); }}><b>+ Register new customer</b><small>Phone {customerQuery.trim()}</small></button>}
          </div>}
        </div>}
        {registering && !selectedCustomer && <div className="pos-customer-register-form"><p className="eyebrow">NEW CUSTOMER</p>
          <label>Phone number<input value={customerQuery} onChange={event => setCustomerQuery(event.target.value)} inputMode="tel" maxLength={40}/></label>
          <label>Customer name<input value={newName} onChange={event => setNewName(event.target.value)} maxLength={120} autoFocus placeholder="Full name" onKeyDown={event => { if (event.key === 'Enter') { event.preventDefault(); void registerCustomer(); } }}/></label>
          <label>Account type<select value={newType} onChange={event => setNewType(event.target.value as 'retail' | 'wholesale')}><option value="retail">Retail</option><option value="wholesale">Wholesale</option></select></label>
          {customerError && <p className="form-error" role="alert">{customerError}</p>}
          <div className="pos-customer-register-actions"><button type="button" className="primary-link form-submit" disabled={customerBusy} onClick={() => void registerCustomer()}>{customerBusy ? 'Saving…' : 'Save & select'}</button><button type="button" className="outline-button" disabled={customerBusy} onClick={() => { setRegistering(false); setCustomerError(''); }}>Cancel</button></div></div>}
      </div>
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