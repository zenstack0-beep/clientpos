'use client';

import { useEffect, useRef, useState, type FormEvent } from 'react';
import { useRouter } from 'next/navigation';
import { farmSaleSchema, type FarmSaleDraft } from '@/lib/validation/farm-sale';
import { money } from '@/lib/financial/decimal';

type BatchOption = { id: string; name: string; available: number; unitPrice: string };
type EditRow = { batchId: string; quantity: string; unitPrice: string };
const empty: EditRow = { batchId: '', quantity: '', unitPrice: '' };
const displayMoney = (value: string) => 'LKR ' + Number(value).toLocaleString('en-LK', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

export function FarmSaleForm({ userId, batches }: { userId: string; batches: BatchOption[] }) {
  const router = useRouter();
  const key = 'bw:pending-farm-sale:' + userId;
  const [pending, setPending] = useState<FarmSaleDraft | null>(null);
  const [rows, setRows] = useState<EditRow[]>([empty]);
  const [method, setMethod] = useState<FarmSaleDraft['paymentMethod']>('cash');
  const [reference, setReference] = useState('');
  const [status, setStatus] = useState<{ error: boolean; text: string } | null>(null);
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
    const input = pending || { saleId: crypto.randomUUID(), paymentMethod: method, reference,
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
      setStatus({ error: false, text: 'Farm sale recorded: ' + displayMoney(result.total) + '. Find the receipt under Farm sales history.' });
      router.refresh();
    } catch (error) {
      setStatus({ error: true, text: (error instanceof Error && error.name !== 'TypeError') ? error.message : 'Connection lost. Retry the same sale when online; do not enter it again.' });
    } finally { lock.current = false; setBusy(false); }
  }
  function editRow(index: number, row: EditRow) {
    setRows(existing => existing.map((current, position) => position === index ? row : current));
  }
  const total = rows.reduce((sum, row) => {
    if (!/^\d{1,10}$/.test(row.quantity) || !/^\d{1,9}(\.\d{1,2})?$/.test(row.unitPrice)) return sum;
    return sum.plus(money(row.unitPrice).times(row.quantity));
  }, money('0')).toFixed(2);

  return <section className="form-panel" id="record-farm-sale">
    <div className="form-panel-head"><div><h2>Record a paid Farm sale</h2>
      <p>Use this only for an outside customer buying directly from the Farm. Moving fish to the Shop or Service is not a Farm sale.</p></div></div>
    {!online && ready && <p role="status">Connect to the internet to record or retry a Farm sale.</p>}
    {!batches.length && !pending && <p>No active batches with available fish in an active tank or pond. Register a linked production batch first.</p>}
    {(batches.length > 0 || pending) && <form className="record-form" onSubmit={submit}>
      <fieldset disabled={!ready || busy || Boolean(pending)}>
        <legend>Fish sold</legend>
        {rows.map((row, index) => {
          const existing = batches.find(batch => batch.id === row.batchId);
          return <div className="record-form" key={index}>
            <label>Farm batch {index + 1}<select value={row.batchId} required onChange={event => editRow(index, { ...row, batchId: event.target.value,
              unitPrice: batches.find(batch => batch.id === event.target.value)?.unitPrice || '' })}>
              <option value="">Choose a batch</option>
              {row.batchId && !existing && <option value={row.batchId}>Batch from pending sale</option>}
              {batches.map(batch => <option key={batch.id} value={batch.id} disabled={rows.some((other, i) => i !== index && other.batchId === batch.id)}>{batch.name} · {batch.available} available</option>)}
            </select></label>
            <label>Quantity {index + 1}<input type="number" required min={1} step={1} max={existing?.available} value={row.quantity} onChange={event => editRow(index, { ...row, quantity: event.target.value })}/></label>
            <label>Unit price (LKR) {index + 1}<input type="number" required min="0.01" max="999999999.99" step="0.01" value={row.unitPrice} onChange={event => editRow(index, { ...row, unitPrice: event.target.value })}/></label>
            {rows.length > 1 && <button type="button" className="outline-button" onClick={() => setRows(existing => existing.filter((_, i) => i !== index))}>Remove row {index + 1}</button>}
          </div>;
        })}
        {rows.length < Math.min(batches.length, 30) && <button type="button" className="outline-button" onClick={() => setRows(current => [...current, empty])}>Add another batch</button>}
        <label>Payment received<select value={method} onChange={event => setMethod(event.target.value as typeof method)}>
          <option value="cash">Farm cash on hand (outside tills)</option><option value="bank_transfer">Bank transfer received</option>
        </select></label>
        {method === 'cash' && <p>Keep this cash separate from all register drawers. This does not change any drawer balance.</p>}
        <label>Payment reference (optional)<input maxLength={100} value={reference} onChange={event => setReference(event.target.value)}/></label>
      </fieldset>
      <p><strong>Total received: {displayMoney(total)}</strong></p>
      <button type="submit" className="primary-button" disabled={!ready || !online || busy}>{busy ? 'Recording…' : pending ? 'Retry same sale' : 'Record paid sale'}</button>
    </form>}
    {status && <p role={status.error ? 'alert' : 'status'} className={status.error ? 'form-error' : 'form-success'}>{status.text}</p>}
  </section>;
}
