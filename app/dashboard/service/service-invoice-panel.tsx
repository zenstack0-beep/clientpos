'use client';

import Link from 'next/link';
import Decimal from 'decimal.js';
import { useState, type FormEvent } from 'react';
import { cashSessionDeviceHeaders, syncPendingOperations } from '@/lib/offline/sync-client';

type RecordedCharge = { id: string; description: string; quantity: string; defaultUnitPrice?: string; rateSource?: 'placement' | 'batch' };
type Panel = { jobNumber: string; invoice: { id: string; invoiceNumber: string } | null; recorded: RecordedCharge[]; cashSessionId?: string; error?: string };
type Charge = { description: string; price: string };

const charge = (quantity: string, rate: string) => {
  try { return new Decimal(quantity).times(rate || '0').toDecimalPlaces(2, Decimal.ROUND_HALF_UP); }
  catch { return new Decimal(0); }
};

export function ServiceInvoicePanel({ jobId, userId, online, pendingMaterials }: { jobId: string; userId: string; online: boolean; pendingMaterials: boolean }) {
  const [panel, setPanel] = useState<Panel>();
  const [rates, setRates] = useState<Record<string, string>>({});
  const [labor, setLabor] = useState<Charge[]>([{ description: '', price: '' }]);
  const [method, setMethod] = useState('');
  const [paid, setPaid] = useState('');
  const [discount, setDiscount] = useState('');
  const [notes, setNotes] = useState('');
  const [review, setReview] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const endpoint = '/api/service/jobs/' + encodeURIComponent(jobId) + '/invoice';
  const unitRate = (item: RecordedCharge) => rates[item.id] ?? item.defaultUnitPrice ?? '';
  const subtotal = (panel?.recorded || []).reduce((sum, item) => sum.plus(charge(item.quantity, unitRate(item))), new Decimal(0))
    .plus(labor.reduce((sum, line) => sum.plus(charge('1', line.price)), new Decimal(0)));
  const total = subtotal.minus(charge('1', discount));
  const due = total.minus(method ? charge('1', paid) : 0);

  async function prepare() {
    if (busy || !online) return;
    setBusy(true); setMessage('');
    try {
      await syncPendingOperations(userId);
      const response = await fetch(endpoint, { cache: 'no-store' });
      const body = await response.json() as Panel;
      if (!response.ok) throw new Error(body.error || 'Could not load service billing.');
      setPanel(body); setReview(false);
    } catch (error) { setMessage(error instanceof Error ? error.message : 'Could not load service billing.'); }
    finally { setBusy(false); }
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!panel || !online || busy || pendingMaterials || !navigator.onLine) return;
    setMessage('');
    if (panel.recorded.some(item => item.id.startsWith('fish:') && unitRate(item) === '')) {
      setMessage('Enter a unit price for every fish line. Enter 0 explicitly for fish included at no extra charge.'); return;
    }
    const charges = labor.filter(line => line.description.trim() || line.price);
    if (charges.some(line => line.description.trim().length < 2 || line.price === '') || !total.gt(0) || due.lt(0) || (method && !charge('1', paid).gt(0))) {
      setMessage('Check each charge and amount received before issuing the invoice.'); return;
    }
    if (!review) { setReview(true); return; }
    setBusy(true);
    try {
      const response = await fetch(endpoint, {
        method: 'POST', headers: { 'Content-Type': 'application/json', ...(method === 'cash' ? cashSessionDeviceHeaders(userId) : {}) },
        body: JSON.stringify({
          recorded: panel.recorded.map(item => ({ id: item.id, price: unitRate(item) || '0' })),
          labor: charges, notes, ...(discount ? { discount } : {}), ...(method ? { payment: { method, amount: paid } } : {}),
          ...(method === 'cash' ? { cashSessionId: panel.cashSessionId } : {})
        })
      });
      const body = await response.json() as { invoice?: NonNullable<Panel['invoice']>; error?: string; existing?: boolean };
      if (!response.ok || !body.invoice) throw new Error(body.error || 'Invoice not confirmed. Reload billing before retrying.');
      setPanel({ ...panel, invoice: body.invoice });
      setMessage(body.existing ? 'This job already has an invoice.' : 'Service invoice issued. No new stock movements were made.');
    } catch (error) { setMessage(error instanceof Error ? error.message : 'Invoice not confirmed. Reload billing before retrying.'); }
    finally { setBusy(false); }
  }

  return <section className="service-job-materials" aria-label="Service billing"><header><div><h4>Service billing</h4><p>Bill for the visit without issuing fish or materials a second time.</p></div></header>
    {pendingMaterials && <p>Some materials have not synced. Sync or resolve them before issuing the invoice.</p>}
    {!online && <p>Connect to the internet to open or issue an invoice.</p>}
    {!panel && <button type="button" className="outline-button" disabled={!online || busy} onClick={() => void prepare()}>{busy ? 'Loading…' : 'Open service billing'}</button>}
    {panel?.invoice && <Link className="outline-button" href={'/dashboard/sales/' + panel.invoice.id}>View / print invoice {panel.invoice.invoiceNumber}</Link>}
    {panel && !panel.invoice && <form className="service-update-form" onSubmit={event => void submit(event)}>
      <fieldset disabled={busy || review} className="service-note-field">
        <legend>Recorded fish and materials</legend>
        <p>Farm selling prices fill fish lines automatically. Confirm or edit the unit prices before billing. For an unpriced fish line, enter the unit price or 0 explicitly if included.</p>
        {panel.recorded.map(item => <label key={item.id}>{item.description} · Qty {item.quantity}
          <input aria-label={'Unit price for ' + item.description} type="number" min="0" max="999999999.99" step="0.01" required={item.id.startsWith('fish:')} placeholder={item.id.startsWith('fish:') ? 'Enter a unit price' : 'Included (0.00)'} value={unitRate(item)} onChange={event => setRates({ ...rates, [item.id]: event.target.value })}/>
          <small>{item.rateSource === 'placement' ? 'Farm price at placement · ' : item.rateSource === 'batch' ? 'Current Farm batch price · ' : ''}Line total LKR {charge(item.quantity, unitRate(item)).toFixed(2)}</small>
        </label>)}
        {!panel.recorded.length && <p>No synced fish or material movements on this visit.</p>}
      </fieldset>
      <fieldset disabled={busy || review} className="service-note-field"><legend>Cleaning, repairs and other fees</legend>
        {labor.map((line, index) => <div key={index}><label>Service charge {index + 1}<input maxLength={120} placeholder="e.g. Tank cleaning or repair labor" value={line.description} onChange={event => setLabor(labor.map((row, i) => i === index ? { ...row, description: event.target.value } : row))}/></label>
          <label>Charge amount<input type="number" min="0" max="999999999.99" step="0.01" value={line.price} onChange={event => setLabor(labor.map((row, i) => i === index ? { ...row, price: event.target.value } : row))}/></label>
          <button type="button" className="outline-button" onClick={() => setLabor(labor.filter((_, i) => i !== index))}>Remove charge</button></div>)}
        <button type="button" className="outline-button" disabled={labor.length >= 25} onClick={() => setLabor([...labor, { description: '', price: '' }])}>Add service charge</button>
      </fieldset>
      <label>Invoice discount<input type="number" min="0" max={subtotal.toFixed(2)} step="0.01" disabled={busy || review} value={discount} onChange={event => setDiscount(event.target.value)}/></label>
      <label>Payment received<select disabled={busy || review} value={method} onChange={event => setMethod(event.target.value)}><option value="">Not paid — invoice balance due</option><option value="cash" disabled={!panel.cashSessionId}>Cash (requires Aquarium Service drawer)</option><option value="bank_transfer">Bank transfer received</option><option value="card">Card payment received</option></select></label>
      {method && <label>Amount received<input required disabled={busy || review} type="number" min="0.01" max="999999999.99" step="0.01" value={paid} onChange={event => setPaid(event.target.value)}/></label>}
      <label>Invoice notes<textarea disabled={busy || review} maxLength={300} value={notes} onChange={event => setNotes(event.target.value)}/></label>
      <div className="service-note-field"><b>Subtotal LKR {subtotal.toFixed(2)} · Total LKR {total.toFixed(2)} · Balance due LKR {due.toFixed(2)}</b>
        {review && <p>Confirm this invoice for job {panel.jobNumber}. This records revenue and any payment entered above. It does not charge the customer or send a message.</p>}</div>
      <button className="primary-button" disabled={!online || busy || pendingMaterials}>{busy ? 'Saving…' : review ? 'Issue service invoice' : 'Review invoice'}</button>
      {review && <button type="button" disabled={busy} className="outline-button" onClick={() => setReview(false)}>Edit charges</button>}
      <button type="button" disabled={!online || busy} className="outline-button" onClick={() => void prepare()}>Reload billing</button>
    </form>}
    {message && <p role="status">{message}</p>}
  </section>;
}
