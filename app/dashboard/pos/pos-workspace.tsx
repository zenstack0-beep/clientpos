'use client';

import Decimal from 'decimal.js';
import Link from 'next/link';
import { Check, ChevronDown, Expand, Minus, Plus, X } from 'lucide-react';
import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { useRouter } from 'next/navigation';
import { commitOfflineOperation } from '@/lib/offline/outbox';
import { getLocalDatabase, prepareUserSync } from '@/lib/offline/database';
import { decryptPayload } from '@/lib/offline/crypto';
import { cashSessionDeviceHeaders, ensureSyncDeviceRegistered, syncPendingOperations } from '@/lib/offline/sync-client';
import { posPriceTier, resolvePosUnitPrice } from '@/lib/shop/pos-price';
import { normalizeCustomerPhone } from '@/lib/shop/customer-phone';
import { money, quantity } from '@/lib/financial/decimal';
import { amountForPosDiscount, allocateMarginSafeBillDiscount, noPosDiscount, POS_MARGIN_ERROR, posMarginHeadroom, validatePosDiscountLimit, type DiscountInput } from '@/modules/shop/pos-discounts';
import type { AdjustmentSeed } from '@/modules/shop/sale-adjustment-draft';
import { settlePosTender } from '@/modules/shop/pos-tender';
import { CounterResume, COUNTER_BROWSER_CHECK } from '@/app/dashboard/cash-registers/counter-resume';
import { filterPosProducts, matchScannedProduct } from '@/lib/shop/pos-search';
import { printSavedReceiptOnce } from './receipt-print';

type Product = { id: string; name: string; sku: string; barcode?: string; category: string; type: string; unitId: string; unitName: string; retailPrice: string; wholesalePrice?: string; trackStock: boolean; available: string; discountCost?: string; syncState?: 'pending' };
type Customer = { id: string; phone?: string; name: string; companyName: string; type: string; creditLimit: string; advance: string };
type CartLine = { productId: string; quantity: string; discount: DiscountInput };
type PricedCartLine = CartLine & { product: Product; price: string | null; amount: Decimal; knownCost: Decimal | null; itemDiscount: Decimal; invalid: string };
type PaymentLine = { method: 'cash' | 'card' | 'bank_transfer' | 'cheque' | 'customer_advance'; amount: string };
type Props = { products: Product[]; customers: Customer[]; units?: Array<{ id: string; name: string; precision?: number }>; role: string; cashSession: { id: string; registerName: string } | null; userId: string; canDiscount: boolean; canCredit: boolean; discountLimit?: number; adjustment?: AdjustmentSeed };

const paymentNames = { cash: 'Cash', card: 'Card terminal', bank_transfer: 'Bank transfer', cheque: 'Cheque', customer_advance: 'Customer advance' };
const displayMoney = (value: Decimal) => `LKR ${value.toDecimalPlaces(2, Decimal.ROUND_HALF_UP).toFixed(2)}`;
const safeDecimal = (value: string) => { try { return new Decimal(value || '0'); } catch { return new Decimal(0); } };

const discountPayload = (entry: DiscountInput) => ({ ...entry, value: new Decimal(entry.value).toFixed(2) });

function DiscountControl({ label, selection, update, scope }: { label: string; selection: DiscountInput; update: (value: DiscountInput) => void; scope: 'item' | 'invoice' }) {
  return <div className={`bw-pos-compact-discount bw-pos-compact-discount--${scope}`} role="group" aria-label={label}>
    <span aria-hidden="true">{scope === 'item' ? 'Disc' : 'Bill discount'}</span>
    <input aria-label={`${label} value`} type="number" inputMode="decimal" min="0" max={selection.mode === 'percent' ? '100' : undefined} step="0.01" value={selection.value}
      onChange={event => update({ ...selection, value: event.target.value })} placeholder="0.00" />
    <select aria-label={`${label} type`} value={selection.mode} onChange={event => update({ mode: event.target.value as DiscountInput['mode'], value: '' })}>
      <option value="amount">LKR</option><option value="percent">%</option>
    </select>
  </div>;
}

function PosCategoryPicker({ categories, value, onChange }: { categories: string[]; value: string; onChange: (value: string) => void }) {
  const disclosure = useRef<HTMLDetailsElement>(null);
  const summary = useRef<HTMLElement>(null);
  const choices = ['', ...categories];
  return <>
    <label className="pos-category-filter bw-pos-category-desktop">Category
      <select value={value} onChange={event => onChange(event.target.value)}>
        {choices.map(category => <option value={category} key={category}>{category || 'All categories'}</option>)}
      </select>
    </label>
    <div className="pos-category-filter bw-pos-category-phone">
      <span id="pos-phone-category-label">Category</span>
      <details ref={disclosure} className="bw-pos-category-mobile" onKeyDown={event => {
        if (event.key === 'Escape' && disclosure.current?.open) {
          event.preventDefault();
          disclosure.current.open = false;
          summary.current?.focus();
        }
      }}>
        <summary ref={summary}><span>{value || 'All categories'}</span><ChevronDown size={16} aria-hidden="true"/></summary>
        <div role="group" aria-labelledby="pos-phone-category-label" className="bw-pos-category-options">
          {choices.map(category => <button type="button" key={category} aria-pressed={value === category} onClick={() => {
            onChange(category);
            if (disclosure.current) disclosure.current.open = false;
            summary.current?.focus();
          }}><span>{category || 'All categories'}</span>{value === category && <Check size={16} aria-hidden="true"/>}</button>)}
        </div>
      </details>
    </div>
  </>;
}

export function PosWorkspace({ products: serverProducts, customers: serverCustomers, units = [], role, cashSession, userId, canDiscount, canCredit, discountLimit = 100, adjustment }: Props) {
  const router = useRouter();
  const searchRef = useRef<HTMLInputElement>(null), customerRef = useRef<HTMLInputElement>(null), checkoutRef = useRef<HTMLFormElement>(null);
  const billReviewRef = useRef<HTMLDialogElement>(null), billReviewListRef = useRef<HTMLDivElement>(null), billReviewButtonRef = useRef<HTMLButtonElement>(null);
  const [products, setProducts] = useState(serverProducts), [customers, setCustomers] = useState(serverCustomers);
  const [search, setSearch] = useState(''), [category, setCategory] = useState(''), [customerId, setCustomerId] = useState(adjustment?.customerId || '');
  const [cart, setCart] = useState<CartLine[]>(adjustment?.items || []), [discount, setDiscount] = useState<DiscountInput>(noPosDiscount);
  const [payments, setPayments] = useState<PaymentLine[]>(adjustment?.payments.length ? adjustment.payments : [{ method: cashSession ? 'cash' : 'bank_transfer', amount: '0.00' }]);
  const [notice, setNotice] = useState(''), [error, setError] = useState(''), [busy, setBusy] = useState(false);
  const [adjustmentReason, setAdjustmentReason] = useState('');
  const adjustmentAttempt = useRef<{ fingerprint: string; saleId: string; reversalId: string } | null>(null);
  const saleAttempt = useRef<{ fingerprint: string; saleId: string; originMode: 'online' | 'offline' } | null>(null);
  const submitting = useRef(false);
  const queuedReceiptIds = useRef(new Set<string>());
  const [postedInvoiceId, setPostedInvoiceId] = useState<string>();
  const [receiptPrintIssue, setReceiptPrintIssue] = useState<string>();
  const [customerPhone, setCustomerPhone] = useState(''), [registering, setRegistering] = useState(false), [customerMessage, setCustomerMessage] = useState('');
  const [newName, setNewName] = useState(''), [newType, setNewType] = useState<'retail' | 'wholesale'>('retail'), [customerBusy, setCustomerBusy] = useState(false), [customerError, setCustomerError] = useState('');
  const [onlineCustomer, setOnlineCustomer] = useState<Customer>();
  const lookupVersion = useRef(0);
  const [lookingUpCustomer, setLookingUpCustomer] = useState(false);
  const selectedCustomer = onlineCustomer?.id === customerId ? onlineCustomer : customers.find(customer => customer.id === customerId);
  // A successful adjustment first restores the original invoice's applied advance.
  const availableAdvance = safeDecimal(selectedCustomer?.advance || '0').plus(
    adjustment && customerId && customerId === adjustment.customerId
      ? adjustment.payments.filter(payment => payment.method === 'customer_advance').reduce((sum, payment) => sum.plus(payment.amount), new Decimal(0))
      : 0
  );
  const priceTier = posPriceTier(selectedCustomer?.type);
  const priceMissing = priceTier === 'wholesale' ? 'Wholesale price not set' : 'Retail price not set';
  function selectCustomer(customer: Customer) {
    setError('');
    setOnlineCustomer(customer); setCustomerId(customer.id); setRegistering(false); setCustomerPhone(''); setCustomerMessage(''); setCustomerError(''); setNewName('');
    if (safeDecimal(customer.advance).lte(0)) setPayments(current => current.map(payment => payment.method === 'customer_advance' ? { ...payment, method: 'cash' } : payment));
  }
  async function lookupActiveCustomer(phone: string): Promise<Customer | undefined> {
    const matches = customers.filter(customer => normalizeCustomerPhone(customer.phone || '') === normalizeCustomerPhone(phone));
    if (!navigator.onLine) {
      if (matches.length > 1) throw new Error('This customer is unavailable.');
      return matches[0];
    }
    // A phone match from IndexedDB may be stale or still pending sync; only
    // select an active server customer when the POS is online.
    const response = await fetch('/api/sales/customer-lookup', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      credentials: 'same-origin', body: JSON.stringify({ phone })
    });
    const result = await response.json() as { customer?: Customer | null; error?: string };
    if (!response.ok) throw new Error(result.error || 'This customer is unavailable.');
    return result.customer || undefined;
  }
  async function lookupCustomer() {
    setCustomerError(''); setCustomerMessage('');
    const version = ++lookupVersion.current;
    const phone = customerPhone.trim();
    if (normalizeCustomerPhone(phone).length < 7) { setLookingUpCustomer(false); setCustomerError('Enter a valid phone number (at least 7 digits).'); setRegistering(false); return; }
    setLookingUpCustomer(true);
    try {
      const match = await lookupActiveCustomer(phone);
      if (version !== lookupVersion.current) return;
      if (match) { selectCustomer(match); return; }
      setRegistering(true); setNewName(''); setCustomerMessage(`No customer is registered with ${phone}.`);
    } catch (cause) {
      if (version === lookupVersion.current) { setRegistering(false); setCustomerError(cause instanceof Error ? cause.message : 'This customer is unavailable.'); }
    } finally { if (version === lookupVersion.current) setLookingUpCustomer(false); }
  }
  function changeCustomer() {
    setError('');
    lookupVersion.current++; setOnlineCustomer(undefined); setCustomerId(''); setCustomerPhone(''); setRegistering(false); setCustomerMessage(''); setCustomerError(''); setNewName('');
    window.setTimeout(() => customerRef.current?.focus(), 0);
  }
  async function registerCustomer() {
    setCustomerError('');
    const name = newName.trim(), phone = customerPhone.trim(), digits = normalizeCustomerPhone(phone);
    if (digits.length < 7) { setCustomerError('Enter a valid phone number (at least 7 digits).'); return; }
    if (!name) { setCustomerError('Enter the customer name.'); return; }
    setCustomerBusy(true);
    const recordId = crypto.randomUUID(), operationId = crypto.randomUUID();
    const record = { name, phone, email: '', type: newType, creditLimit: '0.00', address: '' };
    try {
      const existing = await lookupActiveCustomer(phone);
      if (existing) { selectCustomer(existing); return; }
      await commitOfflineOperation({
        operation: { operationId, createdByUserId: userId, schemaVersion: 1, kind: 'customer.create', divisionId: 'aquarium-shop', payload: { recordId, record } },
        projections: [{ collection: 'customers', id: recordId, divisionId: 'aquarium-shop', data: { id: recordId, ...record }, serverRevision: 0, updatedAt: 0 }]
      });
      window.dispatchEvent(new CustomEvent('bw-local-data-updated'));
      window.dispatchEvent(new CustomEvent('bw-outbox-pending'));
      if (navigator.onLine) await syncPendingOperations(userId);
      const pending = await getLocalDatabase().outbox.get(operationId);
      if (pending?.status === 'conflict' || pending?.status === 'rejected') throw new Error(`Saved on this device, but sync needs attention: ${pending.lastError || 'resolve this record before syncing.'}`);
      setCustomers(current => [...current.filter(customer => customer.id !== recordId), { id: recordId, name, phone, companyName: '', type: newType, creditLimit: '0.00', advance: '0.00' }]);
      setCustomerId(recordId); setRegistering(false); setCustomerPhone(''); setCustomerMessage(''); setNewName(''); setNewType('retail');
      setNotice(`Customer ${name} registered and selected.`);
    } catch (cause) { setCustomerError(cause instanceof Error ? cause.message : 'Customer could not be registered.'); }
    finally { setCustomerBusy(false); }
  }

  const categories = useMemo(() => [...new Set(products.map(product => product.category || 'Uncategorized'))].sort((left, right) => left.localeCompare(right)), [products]);
  const filteredProducts = useMemo(() => filterPosProducts(products, search, category), [products, search, category]);
  const lineItems = useMemo(() => cart.flatMap<PricedCartLine>(line => {
    const product = products.find(row => row.id === line.productId);
    if (!product) return [];
    const price = resolvePosUnitPrice(product, priceTier);
    let unitsSold = new Decimal(0), amount = new Decimal(0), knownCost: Decimal | null = null, itemDiscount = new Decimal(0), invalid = '';
    if (price === null) return [{ ...line, product, price, amount, knownCost, itemDiscount, invalid: product.name + ': ' + priceMissing + '. Remove this item or ask a manager to set its price.' }];
    try {
      unitsSold = quantity(line.quantity || '0', units.find(unit => unit.id === product.unitId)?.precision ?? 3);
      if (!unitsSold.gt(0)) throw new Error('quantity');
      amount = money(safeDecimal(price).times(unitsSold));
      if (product.discountCost !== undefined) knownCost = money(new Decimal(product.discountCost).times(unitsSold));
    } catch { invalid = product.name + ': enter a valid quantity for this unit.'; }
    if (!invalid) try {
      itemDiscount = amountForPosDiscount(canDiscount ? line.discount : noPosDiscount, amount);
      if (itemDiscount.gt(posMarginHeadroom(amount, knownCost))) invalid = product.name + ': ' + POS_MARGIN_ERROR;
    } catch { invalid = product.name + ': enter a valid item discount.'; }
    return [{ ...line, product, price, amount, knownCost, itemDiscount, invalid }];
  }), [cart, products, priceTier, priceMissing, units, canDiscount]);
  const subtotal = lineItems.reduce((sum, line) => sum.plus(line.amount), new Decimal(0));
  const itemDiscountTotal = lineItems.reduce((sum, line) => sum.plus(line.itemDiscount), new Decimal(0));
  const afterItems = subtotal.minus(itemDiscountTotal);
  let invoiceDiscount = new Decimal(0), discountError = lineItems.find(line => line.invalid)?.invalid || '';
  if (!discountError) {
    try {
      invoiceDiscount = amountForPosDiscount(canDiscount ? discount : noPosDiscount, afterItems);
      allocateMarginSafeBillDiscount(lineItems.map(line => posMarginHeadroom(line.amount.minus(line.itemDiscount), line.knownCost)), invoiceDiscount);
      validatePosDiscountLimit(itemDiscountTotal.plus(invoiceDiscount), subtotal, discountLimit);
    } catch (error) {
      const code = error instanceof Error ? error.message : '';
      discountError = code === 'DISCOUNT_EXCEEDS_MARGIN' ? POS_MARGIN_ERROR : code === 'DISCOUNT_LIMIT_EXCEEDED' ? 'The combined discount exceeds the workspace limit.' : 'Enter a valid invoice discount.';
    }
  }
  const total = Decimal.max(0, afterItems.minus(invoiceDiscount));
  const positivePayments = payments.filter(payment => safeDecimal(payment.amount).gt(0));
  let tender: ReturnType<typeof settlePosTender> | undefined;
  let tenderError = '';
  try { tender = settlePosTender(total, positivePayments); }
  catch { tenderError = adjustment
    ? 'The non-cash payments are higher than the revised total. Reduce the payment amounts before saving.'
    : 'Only cash can exceed the unpaid portion of the bill for change. Check the payment amounts.'; }
  const due = total.minus(tender?.paid ?? total);
  const reviseAdvanceAmount = Boolean(adjustment && customerId && !discountError && total.gt(0)
    && payments.length === 1 && payments[0].method === 'customer_advance'
    && safeDecimal(payments[0].amount).gt(total) && availableAdvance.gte(total));

  useEffect(() => {
    if (adjustment) return; // Reissues must use the live catalogue, not cached/offline edits.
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
        const costByProduct = new Map<string, string>();
        for (const row of localStock) {
          if (row.locationId !== 'aquarium-shop' || typeof row.productId !== 'string') continue;
          const available = Decimal.max(0, new Decimal(String(row.onHand || '0')).minus(String(row.reserved || '0')).minus(String(row.offlineAllocated || '0')));
          availableByProduct.set(row.productId, available);
          if (canDiscount && row.weightedAverageCost != null) costByProduct.set(row.productId, String(row.weightedAverageCost));
        }
        const productMap = new Map(serverProducts.map(product => [product.id, product]));
        for (const { entity, data } of localProducts) {
          if (typeof data.id !== 'string' || typeof data.name !== 'string' || data.active === false) continue;
          const cachedCost = data.trackStock !== false ? costByProduct.get(data.id) : data.cost != null ? String(data.cost) : undefined;
          const cached: Product = {
            ...(canDiscount && cachedCost !== undefined ? { discountCost: cachedCost } : {}),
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
  }, [serverProducts, serverCustomers, units, userId, role, canDiscount, adjustment]);

  useEffect(() => {
    function handleShortcut(event: KeyboardEvent) {
      // Never submit the sale or move focus behind the open review.
      if (billReviewRef.current?.open) return;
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
    if (resolvePosUnitPrice(product, priceTier) === null) {
      setError(product.name + ': ' + priceMissing + '.'); setNotice(''); return false;
    }
    setCart(current => {
      const found = current.find(line => line.productId === product.id);
      if (found) return current.map(line => line.productId === product.id ? { ...line, quantity: safeDecimal(line.quantity).plus(1).toString() } : line);
      return [...current, { productId: product.id, quantity: '1', discount: noPosDiscount }];
    });
    setNotice(''); setError(''); setPostedInvoiceId(undefined);
    return true;
  }

  function updatePayment(index: number, update: Partial<PaymentLine>) {
    setPayments(current => current.map((payment, row) => row === index ? { ...payment, ...update } : payment));
  }

  function offerSavedReceipt(saleId: string) {
    setPostedInvoiceId(saleId);
    setReceiptPrintIssue(undefined);
    void printSavedReceiptOnce(saleId).then(
      status => { if (status === 'unavailable') setReceiptPrintIssue(saleId); },
      () => setReceiptPrintIssue(saleId)
    );
  }

  useEffect(() => {
    function onSalePosted(event: Event) {
      const { userId: ownerId, saleId, invoiceNumber } = (event as CustomEvent<{ userId: string; saleId: string; invoiceNumber: string }>).detail;
      if (ownerId !== userId || !queuedReceiptIds.current.delete(saleId)) return;
      setPostedInvoiceId(saleId);
      setReceiptPrintIssue(undefined);
      setNotice(`Bill ${invoiceNumber} saved after synchronization.`);
      void printSavedReceiptOnce(saleId).then(
        status => { if (status === 'unavailable') setReceiptPrintIssue(saleId); },
        () => setReceiptPrintIssue(saleId)
      );
      router.refresh();
    }
    window.addEventListener('bw-shop-sale-posted', onSalePosted);
    return () => window.removeEventListener('bw-shop-sale-posted', onSalePosted);
  }, [router, userId]);

  async function saveOffline(sale: Record<string, unknown>) {
    const saleId = String(sale.saleId);
    await commitOfflineOperation({
      operation: { operationId: saleId, createdByUserId: userId, schemaVersion: 1, kind: 'sale.create', divisionId: String(sale.divisionId), payload: { recordId: saleId, record: sale } },
      projections: [{ collection: 'sales', id: saleId, divisionId: String(sale.divisionId), data: { id: saleId, totalAmount: total.toFixed(2), dueAmount: due.toFixed(2), customerName: selectedCustomer?.name || 'Walk-in customer', status: 'pending-sync', occurredAt: new Date().toISOString() }, serverRevision: 0, updatedAt: 0 }]
    });
    queuedReceiptIds.current.add(saleId);
    setNotice('Sale saved on this device as pending. Do not enter it again.');
    setCart([]); setCustomerId(''); setCustomerPhone(''); setRegistering(false); setDiscount(noPosDiscount); setPayments([{ method: 'cash', amount: '0.00' }]);
    saleAttempt.current = null;
    window.dispatchEvent(new CustomEvent('bw-local-data-updated'));
    window.dispatchEvent(new CustomEvent('bw-outbox-pending'));
    if (navigator.onLine) await syncPendingOperations(userId);
    const queued = await getLocalDatabase().outbox.get(saleId);
    if (queued?.status === 'conflict' || queued?.status === 'rejected') {
      queuedReceiptIds.current.delete(saleId);
      setNotice(`Saved on this device; review required before it can be posted: ${queued.lastError || 'the server needs more information.'}`);
    }

  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (submitting.current || busy || lookingUpCustomer || customerBusy) return;
    submitting.current = true;
    setBusy(true); setError(''); setNotice(''); setPostedInvoiceId(undefined);
    try {
      if (!cart.length || lineItems.length !== cart.length) throw new Error('Add active products to the bill.');
      if (discountError) throw new Error(discountError);
      if (tenderError) throw new Error(tenderError);
      if (payments.some(payment => payment.method === 'cash' && safeDecimal(payment.amount).gt(0)) && !cashSession) throw new Error('Open a cash register session before accepting cash.');
      const saleDraft = { ...(cashSession && (!adjustment || adjustment.hadCash || positivePayments.some(payment => payment.method === 'cash')) ? { cashSessionId: cashSession.id } : {}), divisionId: 'aquarium-shop', locationId: 'aquarium-shop', customerId: customerId || undefined,
        items: lineItems.map(line => ({ productId: line.productId, quantity: line.quantity, ...(canDiscount && safeDecimal(line.discount.value).gt(0) ? { discount: discountPayload(line.discount) } : {}) })),
        ...(canDiscount && safeDecimal(discount.value).gt(0) ? { invoiceDiscountSelection: discountPayload(discount) } : {}),
        payments: positivePayments,
        originMode: navigator.onLine ? 'online' : 'offline', notes: adjustment?.notes || ''
      };

      if (adjustment) {
        if (!navigator.onLine) throw new Error('Reconnect before adjusting a posted bill. Adjustments are never queued offline.');
        const reason = adjustmentReason.trim();
        if (reason.length < 3) throw new Error('Enter a reason for the adjustment.');
        const expectedTotal = total.toFixed(2);
        const fingerprint = JSON.stringify({ saleDraft, reason, expectedTotal });
        const previous = adjustmentAttempt.current;
        const attempt = previous?.fingerprint === fingerprint ? previous : { fingerprint, saleId: crypto.randomUUID(), reversalId: crypto.randomUUID() };
        adjustmentAttempt.current = attempt;
        if (adjustment.hadCash && !saleDraft.cashSessionId) throw new Error('Open your Shop cash drawer to adjust this cash invoice.');
        if (saleDraft.cashSessionId) {
          const registration = await ensureSyncDeviceRegistered(userId);
          if (!registration.registered) throw new Error(registration.message);
        }
        let response: Response;
        try {
          response = await fetch(`/api/sales/${adjustment.id}/adjust`, { method: 'POST', headers: { 'Content-Type': 'application/json', ...(saleDraft.cashSessionId ? cashSessionDeviceHeaders(userId) : {}) }, credentials: 'same-origin', body: JSON.stringify({ reason, expectedTotal, reversalId: attempt.reversalId, sale: { ...saleDraft, saleId: attempt.saleId } }) });
        } catch { throw new Error('Could not confirm the adjustment. Retry without changing the form or check Sales & Returns.'); }
        const result = await response.json().catch(() => null);
        if (!response.ok || !result?.sale?.saleId) throw new Error(result?.error || 'Could not confirm the adjustment. Retry without changing the form.');
        router.push(`/dashboard/sales/${result.sale.saleId}?${new URLSearchParams({ returnTo: adjustment.returnTo })}`);
        router.refresh();
        return;
      }

      const originMode: 'online' | 'offline' = navigator.onLine ? 'online' : 'offline';
      const fingerprint = JSON.stringify({ ...saleDraft, originMode: undefined });
      const previous = saleAttempt.current;
      const attempt: NonNullable<typeof saleAttempt.current> = previous?.fingerprint === fingerprint ? previous : { fingerprint, saleId: crypto.randomUUID(), originMode };
      saleAttempt.current = attempt;
      const saleId = attempt.saleId;
      const sale = { ...saleDraft, saleId, originMode: attempt.originMode };
      if (!navigator.onLine) { await saveOffline(sale); return; }
      if (positivePayments.some(payment => payment.method === 'cash')) {
        const registration = await ensureSyncDeviceRegistered(userId);
        if (!registration.registered) throw new Error(registration.message);
      }
      let response: Response;
      try {
        response = await fetch('/api/sales', { method: 'POST', headers: { 'Content-Type': 'application/json', ...(sale.cashSessionId ? cashSessionDeviceHeaders(userId) : {}) }, credentials: 'same-origin', body: JSON.stringify(sale) });
      } catch {
        await saveOffline(sale);
        return;
      }
      const result = await response.json().catch(() => null) as { sale?: { saleId: string; invoiceNumber: string; totalAmount: string; dueAmount: string; changeAmount?: string }; error?: string } | null;
      if (!response.ok) {
        if (response.status === 408 || response.status >= 500) { await saveOffline(sale); return; }
        if (response.status === 409 && cashSession) window.dispatchEvent(new Event(COUNTER_BROWSER_CHECK));
        throw new Error(result?.error || 'Sale could not be completed.');
      }
      if (result?.sale?.saleId !== saleId || !result.sale.invoiceNumber) {
        // The server may have committed this sale before the response was lost or
        // replaced. Recover using the same sale ID, never a second checkout.
        await saveOffline(sale);
        return;
      }
      saleAttempt.current = null;
      offerSavedReceipt(saleId);
      const change = safeDecimal(result.sale?.changeAmount || '0');
      setNotice(`Bill ${result.sale?.invoiceNumber || ''} saved · ${displayMoney(safeDecimal(result.sale?.totalAmount || total.toFixed(2)))}${safeDecimal(result.sale?.dueAmount || '0').gt(0) ? ` · balance ${displayMoney(safeDecimal(result.sale?.dueAmount || '0'))}` : ''}${change.gt(0) ? ` · change ${displayMoney(change)}` : ''}`);
      setCart([]); setCustomerId(''); setCustomerPhone(''); setRegistering(false); setDiscount(noPosDiscount); setPayments([{ method: 'cash', amount: '0.00' }]);
      router.refresh();
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'Sale could not be saved.'); }
    finally { submitting.current = false; setBusy(false); }
  }

  return <div className="pos-layout">
    <section className="pos-products">
      <div className="pos-customer pos-customer-lookup">
        {selectedCustomer ? <div className="pos-customer-chip"><div><small>Billing for</small><b>{selectedCustomer.companyName ? `${selectedCustomer.companyName} · ` : ''}{selectedCustomer.name}</b><small>{selectedCustomer.phone || 'No phone'} · {selectedCustomer.type}{safeDecimal(selectedCustomer.advance).gt(0) ? ` · advance LKR ${selectedCustomer.advance}` : ''}</small></div><button type="button" className="outline-button" onClick={changeCustomer}>Change customer</button></div>
        : <>
          <label htmlFor="pos-customer-phone">Customer phone number <small>(optional — leave empty for a walk-in sale)</small></label>
          <div className="pos-customer-search"><input id="pos-customer-phone" ref={customerRef} type="tel" inputMode="tel" autoComplete="off" value={customerPhone} placeholder="Enter customer phone number" maxLength={20}
            onChange={event => { lookupVersion.current++; setLookingUpCustomer(false); setCustomerPhone(event.target.value.replace(/[^\d+\s()-]/g, '')); setRegistering(false); setCustomerMessage(''); setCustomerError(''); }}
            onKeyDown={event => { if (event.key === 'Enter') { event.preventDefault(); lookupCustomer(); } }} />
            <button type="button" className="primary-link form-submit" onClick={lookupCustomer}>Find customer</button></div>
          {customerError && !registering && <p className="form-error" role="alert">{customerError}</p>}
          {registering && <div className="pos-customer-register-form"><p className="eyebrow">NEW CUSTOMER</p><p className="pos-hint">{customerMessage} Add their name to create a customer profile.</p>
            <label>Customer name<input value={newName} onChange={event => setNewName(event.target.value)} maxLength={120} autoFocus autoComplete="off" placeholder="Customer name" onKeyDown={event => { if (event.key === 'Enter') { event.preventDefault(); void registerCustomer(); } }}/></label>
            <label>Account type<select value={newType} onChange={event => setNewType(event.target.value as 'retail' | 'wholesale')}><option value="retail">Retail</option><option value="wholesale">Wholesale</option></select></label>
            {customerError && <p className="form-error" role="alert">{customerError}</p>}
            <div className="pos-customer-register-actions"><button type="button" className="primary-link form-submit" disabled={customerBusy} onClick={() => void registerCustomer()}>{customerBusy ? 'Saving…' : 'Register customer'}</button><button type="button" className="outline-button" disabled={customerBusy} onClick={() => { setRegistering(false); setCustomerError(''); }}>Cancel</button></div></div>}
        </>}
      </div>
      <div className="pos-section-head"><div><h2>Products</h2></div><span className="pos-stock-label">{priceTier === 'wholesale' ? 'Wholesale prices' : 'Retail prices'}</span></div>
      <div className="bw-pos-main-catalog-filters">
      <label className="pos-search">Search by name, SKU or barcode<input ref={searchRef} value={search} onChange={event => setSearch(event.target.value)} onKeyDown={event => {
        if (event.key !== 'Enter') return;
        const scanned = matchScannedProduct(products, search);
        if (!scanned) return;
        event.preventDefault(); if (addProduct(scanned)) { setSearch(''); setNotice(`${scanned.name} added by scan.`); }
      }} autoFocus placeholder="Type to search or scan a barcode" /><small>Shortcuts: / or Ctrl/⌘+K search · F2 customer · Ctrl/⌘+Enter complete</small></label>
      {categories.length > 1 && <PosCategoryPicker categories={categories} value={category} onChange={setCategory}/>}
      </div>
      <div className="pos-product-grid" role="region" aria-label="Available products" tabIndex={0}>{filteredProducts.map(product => { const price = resolvePosUnitPrice(product, priceTier); return <button type="button" className="pos-product-card" key={product.id} disabled={price === null} onClick={() => addProduct(product)}><b>{product.name}{product.syncState === 'pending' && <span className="pos-pending-tag">Pending sync</span>}</b><small>{product.sku} · {product.unitName}</small><strong>{price === null ? priceMissing : displayMoney(safeDecimal(price))}</strong><small>{product.trackStock ? `${product.available} available` : 'Non-stock item'}</small></button>; })}</div>
      {filteredProducts.length === 0 && <p className="table-empty">No matching products.</p>}
    </section>
    <section className="pos-checkout" aria-labelledby="pos-bill-heading">
      <div className="bw-pos-bill-head">
      <div className="pos-section-head"><div><h2 id="pos-bill-heading">{adjustment ? 'Adjust bill' : 'Current Bill'}</h2></div><div className="bw-pos-bill-heading-actions">
         <span className="pos-lines-count">{cart.length} {cart.length === 1 ? 'item type' : 'item types'}</span>
         <button ref={billReviewButtonRef} type="button" className="outline-button bw-pos-review-open" disabled={!cart.length || busy} aria-haspopup="dialog" onClick={() => {
           billReviewRef.current?.showModal();
           billReviewListRef.current?.scrollTo({ top: 0 });
         }}><Expand size={16} aria-hidden="true"/>Review full bill</button>
       </div></div>
      {adjustment && <p className="pos-hint"><strong>{adjustment.invoiceNumber}</strong> · Online only. A new invoice replaces the original only after saving succeeds. Current catalogue prices apply; saved discounts are carried into item lines. <Link href={`/dashboard/sales/${adjustment.id}?${new URLSearchParams({ returnTo: adjustment.returnTo })}`}>Cancel adjustment</Link></p>}
      <p className="pos-hint">{cashSession ? `Cash drawer: ${cashSession.registerName}` : <>Cash tender needs an open drawer session. <a href="/dashboard/cash-registers">Open cash registers</a></>}</p>
      {cashSession && <CounterResume key={cashSession.id} sessionId={cashSession.id} registerName={cashSession.registerName} userId={userId}/>}
      </div>
      <div className="bw-pos-bill-lines" role="region" aria-label="Bill items" tabIndex={0}>
      <div className="pos-cart">
        {lineItems.map(line => <article className="pos-cart-line bw-pos-item" key={line.productId}>
          <div className="bw-pos-item-row">
            <b className="bw-pos-item-name" title={line.product.sku}>{line.product.name}</b>
            <strong className="bw-pos-item-amount">{line.price === null ? '—' : displayMoney(line.amount.minus(line.itemDiscount))}</strong>
            <button type="button" className="bw-pos-item-remove" aria-label={`Remove ${line.product.name}`} title="Remove item" onClick={() => setCart(current => current.filter(row => row.productId !== line.productId))}><X size={15} aria-hidden="true"/></button>
          </div>
          <div className="bw-pos-line-controls">
            <div className="bw-pos-qty-controls" role="group" aria-label={`Quantity for ${line.product.name}`}>
              <button type="button" aria-label={`Decrease ${line.product.name} quantity`} disabled={safeDecimal(line.quantity).lte(1)} onClick={() => setCart(current => current.map(row => row.productId === line.productId && safeDecimal(row.quantity).gt(1) ? { ...row, quantity: safeDecimal(row.quantity).minus(1).toString() } : row))}><Minus size={13} aria-hidden="true"/></button>
              <input className="bw-pos-item-qty" aria-label={`${line.product.name} quantity`} type="number" inputMode="decimal" min="0.001" step="0.001" value={line.quantity}
                onChange={event => setCart(current => current.map(row => row.productId === line.productId ? { ...row, quantity: event.target.value } : row))}/>
              <button type="button" aria-label={`Increase ${line.product.name} quantity`} onClick={() => setCart(current => current.map(row => row.productId === line.productId ? { ...row, quantity: safeDecimal(row.quantity).plus(1).toString() } : row))}><Plus size={13} aria-hidden="true"/></button>
            </div>
            <small className="bw-pos-item-unit">{line.price === null ? priceMissing : `${displayMoney(safeDecimal(line.price))} / ${line.product.unitName}`}</small>
            {canDiscount && <DiscountControl scope="item" label={`Discount for ${line.product.name}`} selection={line.discount} update={value => setCart(current => current.map(row => row.productId === line.productId ? { ...row, discount: value } : row))}/>}
          </div>
        </article>)}
        {!cart.length && <p className="pos-empty">Select products to start a bill.</p>}
      </div>
      </div>
      {(canDiscount || discountError) && <div className="bw-pos-bill-discount">
        {canDiscount && <DiscountControl scope="invoice" label="Bill discount" selection={discount} update={setDiscount}/>}
        {discountError && <p className="form-error" role="alert">{discountError}</p>}
      </div>}
      <div className="pos-totals"><div><span>Subtotal</span><b>{displayMoney(subtotal)}</b></div>{canDiscount && <><div><span>Item discounts</span><b>− {displayMoney(itemDiscountTotal)}</b></div><div><span>Invoice discount</span><b>− {displayMoney(invoiceDiscount)}</b></div></>}<div className="pos-total"><span>Total</span><b>{displayMoney(total)}</b></div></div>
      <form ref={checkoutRef} className="pos-payments" onSubmit={submit}>
        <div className="bw-pos-payment-fields">
        <div className="pos-section-head"><h3>Payment</h3><button type="button" className="text-button" disabled={payments.length >= 3} onClick={() => setPayments(current => [...current, { method: 'card', amount: '0.00' }])}>Add split payment</button></div>
        {payments.map((payment, index) => <div className="pos-payment-row" key={index}><select aria-label={`Payment method ${index + 1}`} value={payment.method} onChange={event => updatePayment(index, { method: event.target.value as PaymentLine['method'] })}><option value="cash">Cash</option><option value="card">Card terminal</option><option value="bank_transfer">Bank transfer</option><option value="cheque">Cheque</option>{customerId && availableAdvance.gt(0) && <option value="customer_advance">Customer advance · {displayMoney(availableAdvance)}</option>}</select><input aria-label={`Payment amount ${index + 1}`} type="number" min="0" step="0.01" value={payment.amount} onChange={event => updatePayment(index, { amount: event.target.value })}/>{payments.length > 1 && <button className="text-button" type="button" onClick={() => setPayments(current => current.filter((_, row) => row !== index))}>Remove</button>}</div>)}
        {tenderError ? <p className="form-error" role="alert">{tenderError}</p> : <div className="pos-balance"><span>{due.gt(0) ? 'Balance due' : 'Change'}</span><b>{displayMoney(due.gt(0) ? due : tender?.change ?? new Decimal(0))}</b></div>}
        {reviseAdvanceAmount && <button type="button" className="outline-button" onClick={() => updatePayment(0, { amount: total.toFixed(2) })}>Use revised total for advance</button>}
        {due.gt(0) && (!customerId || !canCredit) && <p className="pos-hint">A customer and credit permission are required to leave a balance.</p>}
        {payments.some(payment => payment.method === 'cheque' && safeDecimal(payment.amount).gt(0)) && <p className="pos-hint">Cheque is recorded as unverified. This does not deposit or clear the cheque.</p>}
        {payments.some(payment => (payment.method === 'card' || payment.method === 'bank_transfer') && safeDecimal(payment.amount).gt(0)) && <p className="pos-hint">Card and bank payments are recorded as unverified declarations; no card details are stored.</p>}
        {adjustment && <label>Reason for adjustment (required)<input required minLength={3} maxLength={240} value={adjustmentReason} onChange={event => setAdjustmentReason(event.target.value)}/></label>}
        {error && <p className="form-error" role="alert">{error}</p>}{notice && <p className="sync-notice" role="status">{notice}</p>}
        {postedInvoiceId && receiptPrintIssue === postedInvoiceId && <p className="pos-hint" role="status">Automatic printing was unavailable. Use View / print bill to print this saved receipt.</p>}
        {postedInvoiceId && <Link className="outline-button" href={`/dashboard/sales/${postedInvoiceId}`}>View / print bill</Link>}
        </div>
        <button className="primary-link form-submit" disabled={busy || lookingUpCustomer || customerBusy || !cart.length || !!discountError || !!tenderError}>{busy ? 'Saving…' : adjustment ? 'Save adjustment' : 'Complete sale'}</button>
      </form>
    </section>
    <dialog ref={billReviewRef} className="bw-pos-review" aria-labelledby="bw-pos-review-title" aria-describedby="bw-pos-review-help" onClose={() => billReviewButtonRef.current?.focus()}>
      <header className="bw-pos-review-header">
        <div>
          <h2 id="bw-pos-review-title">{adjustment ? 'Review adjusted bill' : 'Review current bill'}</h2>
          <p id="bw-pos-review-help">{cart.length} {cart.length === 1 ? 'item type' : 'item types'} · Check every item and quantity before completing the bill.</p>
        </div>
        <button type="button" className="outline-button bw-pos-review-close" aria-label="Close bill review" autoFocus onClick={() => billReviewRef.current?.close()}><X size={20} aria-hidden="true"/></button>
      </header>
      <div ref={billReviewListRef} className="bw-pos-review-list" role="region" aria-label="Full bill items" tabIndex={0}>
        <ol>
          {lineItems.map(line => <li key={line.productId}>
            <div className="bw-pos-review-line">
              <div><b>{line.product.name}</b><small>{line.product.sku}</small></div>
              <div className="bw-pos-review-quantity"><b>{line.quantity || '—'} {line.product.unitName}</b><small>{line.price === null ? priceMissing : `${displayMoney(safeDecimal(line.price))} each`}</small></div>
              <strong className="bw-pos-review-amount">{line.price === null || line.invalid ? '—' : displayMoney(line.amount.minus(line.itemDiscount))}</strong>
              {line.invalid && <p className="form-error bw-pos-review-line-error">{line.invalid}</p>}
            </div>
          </li>)}
        </ol>
      </div>
      <footer className="bw-pos-review-footer">
        {lineItems.length !== cart.length && <p className="form-error">Some products are no longer available. Return to the bill to check it.</p>}
        {discountError && <p className="form-error">{discountError}</p>}
        <div className="bw-pos-review-total">
          <div><span>Total</span><b>{displayMoney(total)}</b></div>
          <button type="button" className="primary-link form-submit" onClick={() => billReviewRef.current?.close()}>Back to bill</button>
        </div>
      </footer>
    </dialog>
  </div>;
}