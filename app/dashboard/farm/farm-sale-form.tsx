'use client';

import { useEffect, useRef, useState, type FormEvent } from 'react';
import Link from 'next/link';
import { Plus, ReceiptText, Trash2 } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { farmSaleSchema, type FarmSaleDraft } from '@/lib/validation/farm-sale';
import { money } from '@/lib/financial/decimal';
import { farmReceiptPath, formatFarmMoney, type FarmPaymentMethod } from './farm-sale-display';
import styles from './farm-sale-form.module.css';

type BatchOption = { id: string; name: string; available: number; unitPrice: string };
type EditRow = { batchId: string; quantity: string; unitPrice: string };
const empty: EditRow = { batchId: '', quantity: '', unitPrice: '' };
type PendingSale = FarmSaleDraft & { customerId?: string };
type CustomerOption = { id: string; name: string };

function rowAmount(row: EditRow) {
  if (!row.batchId || !/^\d{1,10}$/.test(row.quantity) || !/^\d{1,9}(\.\d{1,2})?$/.test(row.unitPrice)) return null;
  return money(row.unitPrice).times(row.quantity);
}

export function FarmSaleForm({ userId, batches, customers = [] }: { userId: string; batches: BatchOption[]; customers?: CustomerOption[] }) {
  const router = useRouter();
  const key = 'bw:pending-farm-sale:' + userId;
  const [pending, setPending] = useState<PendingSale | null>(null);
  const [rows, setRows] = useState<EditRow[]>([empty]);
  const [method, setMethod] = useState<FarmPaymentMethod>('cash');
  const [customerId, setCustomerId] = useState('');
  const [reference, setReference] = useState('');
  const [status, setStatus] = useState<{ error: boolean; text: string; receiptId?: string } | null>(null);
  const [ready, setReady] = useState(false);
  const [online, setOnline] = useState(false);
  const [busy, setBusy] = useState(false);
  const lock = useRef(false);

  useEffect(() => {
    const restore = window.setTimeout(() => {
      try {
        const cached = sessionStorage.getItem(key);
        if (cached) {
          const decoded = farmSaleSchema.safeParse(JSON.parse(cached));
          if (decoded.success) {
            setPending(decoded.data);
            setRows(decoded.data.lines.map(row => ({ ...row, quantity: String(row.quantity) })));
            setMethod(decoded.data.paymentMethod);
            setReference(decoded.data.reference);
            setCustomerId((decoded.data as PendingSale).customerId || '');
            setStatus({ error: true, text: 'A sale was not confirmed in this tab. Retry the same sale before starting another.' });
          }
        }
      } catch { /* In private storage modes the active page still tracks the sale. */ }
      setOnline(navigator.onLine);
      setReady(true);
    }, 0);
    const connected = () => setOnline(navigator.onLine);
    window.addEventListener('online', connected);
    window.addEventListener('offline', connected);
    return () => { window.clearTimeout(restore); window.removeEventListener('online', connected); window.removeEventListener('offline', connected); };
  }, [key]);

  function clearPending() {
    setPending(null);
    try { sessionStorage.removeItem(key); } catch { /* storage not available */ }
  }
  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!ready || !online || lock.current) return;
    if (!pending && method === 'credit' && !customerId) {
      setStatus({ error: true, text: 'Select a customer for this credit sale.' });
      return;
    }
    const input = pending || { saleId: crypto.randomUUID(), paymentMethod: method, reference, ...(customerId ? { customerId } : {}),
      lines: rows.map(row => ({ ...row, quantity: Number(row.quantity) })) };
    const parsed = farmSaleSchema.safeParse(input);
    if (!parsed.success) {
      setStatus({ error: true, text: 'Choose each batch once and enter a whole quantity and positive selling price for each row.' });
      return;
    }
    lock.current = true;
    setBusy(true);
    setStatus(null);
    setPending(parsed.data);
    try { sessionStorage.setItem(key, JSON.stringify(parsed.data)); } catch { /* storage not available */ }
    try {
      const response = await fetch('/api/farm/sales', { method: 'POST', headers: { 'Content-Type': 'application/json' },
        credentials: 'same-origin', body: JSON.stringify(parsed.data) });
      const result = await response.json();
      if (!response.ok) {
        // These responses establish that the transaction could not have committed the submitted sale.
        if (response.status === 400 || response.status === 409 || response.status === 415) {
          clearPending();
          router.refresh();
        }
        throw new Error(result.error || 'Could not confirm this sale.');
      }
      if (result.id !== parsed.data.saleId || typeof result.total !== 'string') throw new Error('Could not verify the receipt. Retry the same sale.');
      clearPending();
      setRows([empty]);
      setReference('');
      setCustomerId('');
      setStatus({ error: false, text: 'Farm sale recorded: ' + formatFarmMoney(result.total) + '.', receiptId: result.id });
      router.refresh();
    } catch (error) {
      setStatus({ error: true, text: (error instanceof Error && error.name !== 'TypeError') ? error.message : 'Connection lost. Retry the same sale when online; do not enter it again.' });
    } finally { lock.current = false; setBusy(false); }
  }
  function editRow(index: number, row: EditRow) {
    setRows(existing => existing.map((current, position) => position === index ? row : current));
  }
  const total = rows.reduce((sum, row) => sum.plus(rowAmount(row) ?? 0), money('0')).toFixed(2);
  const isCredit = method === 'credit';

  return <section className={`form-panel ${styles.salePanel}`} id="record-farm-sale">
    <header className={styles.header}>
      <span className={styles.headerIcon}><ReceiptText size={23} aria-hidden="true"/></span>
      <div><h2>Record a Farm sale</h2><p>For customers buying directly from the Farm. Use a stock transfer when moving fish to the Shop or Service.</p></div>
    </header>
    {!online && ready && <p className={`form-error ${styles.notice}`} role="status">Connect to the internet to record or retry a Farm sale.</p>}
    {!batches.length && !pending && <p className={styles.empty}>No active batches have fish available in an active tank or pond. Register a linked production batch first.</p>}
    {(batches.length > 0 || pending) && <form className={styles.saleForm} onSubmit={submit}>
      <fieldset className={styles.fields} disabled={!ready || busy || Boolean(pending)}>
        <legend>Fish sold</legend>
        <div className={styles.lineList}>
          {rows.map((row, index) => {
            const existing = batches.find(batch => batch.id === row.batchId);
            const amount = rowAmount(row);
            return <div className={styles.line} key={index}>
              <label className={styles.batch}>Farm batch {index + 1}<select value={row.batchId} required onChange={event => editRow(index, { ...row, batchId: event.target.value,
                unitPrice: batches.find(batch => batch.id === event.target.value)?.unitPrice || '' })}>
                <option value="">Choose a batch</option>
                {row.batchId && !existing && <option value={row.batchId}>Batch from pending sale</option>}
                {batches.map(batch => <option key={batch.id} value={batch.id} disabled={rows.some((other, i) => i !== index && other.batchId === batch.id)}>{batch.name} · {batch.available} available</option>)}
              </select></label>
              <label>Quantity {index + 1}<input type="number" required min={1} step={1} max={existing?.available} inputMode="numeric" value={row.quantity} onChange={event => editRow(index, { ...row, quantity: event.target.value })}/></label>
              <label>Unit price (LKR) {index + 1}<input type="number" required min="0.01" max="999999999.99" step="0.01" inputMode="decimal" value={row.unitPrice} onChange={event => editRow(index, { ...row, unitPrice: event.target.value })}/></label>
              <div className={styles.lineTotal}><span>Line total</span><strong>{amount === null ? '—' : formatFarmMoney(amount.toFixed(2))}</strong></div>
              {rows.length > 1 && <button type="button" className={`outline-button ${styles.remove}`} aria-label={`Remove row ${index + 1}`} onClick={() => setRows(existing => existing.filter((_, i) => i !== index))}><Trash2 size={16} aria-hidden="true"/></button>}
            </div>;
          })}
        </div>
        {!pending && rows.length < Math.min(batches.length, 30) && <button type="button" className={`outline-button ${styles.add}`} onClick={() => setRows(current => [...current, empty])}><Plus size={16} aria-hidden="true"/>Add another batch</button>}
      </fieldset>
      <fieldset className={styles.fields} disabled={!ready || busy || Boolean(pending)}>
        <legend>Customer &amp; payment</legend>
        <div className={styles.paymentFields}>
          <label>Payment method<select value={method} onChange={event => setMethod(event.target.value as FarmPaymentMethod)}>
            <option value="cash">Farm cash on hand</option>
            <option value="bank_transfer">Bank transfer</option>
            <option value="cheque">Cheque</option>
            <option value="credit">Credit sale (pay later)</option>
          </select></label>
          <label>Customer {isCredit ? '(required)' : '(optional)'}<select required={isCredit} value={customerId} onChange={event => setCustomerId(event.target.value)}>
            <option value="">{isCredit ? 'Choose a customer' : 'Walk-in customer'}</option>
            {customerId && !customers.some(customer => customer.id === customerId) && <option value={customerId}>Customer from pending sale</option>}
            {customers.map(customer => <option key={customer.id} value={customer.id}>{customer.name}</option>)}
          </select></label>
          <label>{method === 'cheque' ? 'Cheque number / reference' : 'Reference'} (optional)<input maxLength={100} value={reference} onChange={event => setReference(event.target.value)}/></label>
        </div>
        <p className={styles.help}>{method === 'cash' ? 'Keep Farm cash outside the register drawers. This sale does not change any drawer balance.'
          : isCredit ? 'No payment is taken now. Record later payments in Receive Payment.'
          : method === 'cheque' ? 'This records the cheque as unverified. It does not clear or deposit the cheque.'
          : 'Record the transfer here. This does not change any register drawer balance.'}</p>
      </fieldset>
      <div className={styles.action}>
        <div className={styles.total}><span>{isCredit ? 'Balance due' : 'Sale total'}</span><strong>{formatFarmMoney(total)}</strong></div>
        <button type="submit" className="primary-button" disabled={!ready || !online || busy}>{busy ? 'Recording…' : pending ? 'Retry same sale' : isCredit ? 'Record credit sale' : 'Record Farm sale'}</button>
      </div>
    </form>}
    {status && <div className={styles.statusRow}>
      <p role={status.error ? 'alert' : 'status'} className={status.error ? 'form-error' : 'form-success'}>{status.text}</p>
      {status.receiptId && <Link className="outline-button" href={farmReceiptPath(status.receiptId)}>View / print receipt</Link>}
    </div>}
  </section>;
}
