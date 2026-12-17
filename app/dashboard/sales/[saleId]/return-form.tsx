'use client';

import { useRef, useState } from 'react';
import Decimal from 'decimal.js';
import { commitOfflineOperation } from '@/lib/offline/outbox';
import { getLocalDatabase } from '@/lib/offline/database';
import { cashSessionDeviceHeaders, syncPendingOperations } from '@/lib/offline/sync-client';

type ReturnLine = { lineIndex: number; name: string; sku: string; soldQuantity: string; returnedQuantity: string; netAmount: string; precision: number; trackStock?: boolean };
type Tender = 'cash' | 'card' | 'bank_transfer' | 'cheque' | 'customer_credit';
type CashSessionInfo = { id: string; divisionId: string; registerName: string };

export function SaleReturnForm({ saleId, divisionId, customerId, userId, lines, tenders, cashSession, initiallyOpen = false }: { saleId: string; divisionId: string; customerId?: string; userId: string; lines: ReturnLine[]; tenders: Array<{ method: Exclude<Tender, 'customer_credit'>; available: string }>; cashSession: CashSessionInfo | null; initiallyOpen?: boolean }) {
  const cashAvailable = !!cashSession && cashSession.divisionId === divisionId;
  const cashTenderExists = tenders.some(row => row.method === 'cash' && Number(row.available) > 0);
  const availableMethods: Tender[] = [...tenders.filter(row => Number(row.available) > 0 && (row.method !== 'cash' || cashAvailable)).map(row => row.method), ...(customerId ? ['customer_credit' as const] : [])];
  const [open, setOpen] = useState(initiallyOpen), [method, setMethod] = useState<Tender>(availableMethods[0] || 'customer_credit');
  const [quantities, setQuantities] = useState<Record<number, string>>({}), [reason, setReason] = useState(''), [notes, setNotes] = useState('');
  const [restock, setRestock] = useState<Record<number, boolean>>({});
  const [returned, setReturned] = useState<Record<number, string>>(() => Object.fromEntries(lines.map(line => [line.lineIndex, line.returnedQuantity])));
  const remainingQuantity = (line: ReturnLine) => Decimal.max(0, new Decimal(line.soldQuantity).minus(returned[line.lineIndex] ?? line.returnedQuantity)).toFixed(line.precision);
  const [busy, setBusy] = useState(false), [message, setMessage] = useState('');
  const submitting = useRef(false);
  const attempt = useRef<{ fingerprint: string; returnId: string; operationId: string; occurredAt: string } | null>(null);
  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (submitting.current) return;
    setMessage('');
    if (!availableMethods.includes(method) || (method === 'cash' && !cashAvailable)) { setBusy(false); setMessage('Open a matching division cash session before refunding cash.'); return; }
    if (method === 'cash' && !navigator.onLine) { setBusy(false); setMessage('Cash refunds need a live connection so the drawer and refund post together.'); return; }
    const items = lines.map(line => ({ lineIndex: line.lineIndex, quantity: quantities[line.lineIndex] || '0', ...(restock[line.lineIndex] === false && { restock: false }) })).filter(row => Number(row.quantity) > 0);
    if (!items.length) { setBusy(false); setMessage('Enter a return quantity for at least one invoice line.'); return; }
    const online = navigator.onLine;
    const input = { saleId, ...(method === 'cash' && cashSession ? { cashSessionId: cashSession.id } : {}), divisionId, lines: items, refundMethod: method, reason, notes, originMode: online ? 'online' : 'offline' };
    const fingerprint = JSON.stringify(input);
    const saved = attempt.current?.fingerprint === fingerprint ? attempt.current : { fingerprint, returnId: crypto.randomUUID(), operationId: crypto.randomUUID(), occurredAt: new Date().toISOString() };
    attempt.current = saved;
    const { returnId, operationId, occurredAt } = saved;
    const record = { returnId, ...input, occurredAt };
    submitting.current = true;
    setBusy(true);
    try {
      if (!online) {
        await commitOfflineOperation({ operation: { operationId, createdByUserId: userId, schemaVersion: 1, kind: 'sale.return', divisionId, payload: { recordId: returnId, record } }, projections: [{ collection: 'sale_returns', id: returnId, divisionId, serverRevision: 0, updatedAt: Date.now(), data: { id: returnId, saleId, refundMethod: method, lines: items, status: 'pending-sync' } }] });
        setReturned(current => ({ ...current, ...Object.fromEntries(items.map(line => [line.lineIndex, new Decimal(current[line.lineIndex] || 0).plus(line.quantity).toFixed(3)])) }));
        window.dispatchEvent(new CustomEvent('bw-outbox-pending'));
      } else {
        const response = await fetch(`/api/sales/${saleId}/returns`, { method: 'POST', headers: { 'Content-Type': 'application/json', ...(record.refundMethod === 'cash' ? cashSessionDeviceHeaders(userId) : {}) }, credentials: 'same-origin', body: JSON.stringify(record) });
        const result = await response.json();
        if (!response.ok) throw new Error(result.error || 'Return could not be recorded.');
        setMessage(`Return ${result.saleReturn.returnNumber} recorded for LKR ${result.saleReturn.refundAmount}.`);
        setBusy(false); window.location.reload(); return;
      }
      if (navigator.onLine) await syncPendingOperations(userId);
      const pending = await getLocalDatabase().outbox.get(operationId);
      if (pending?.status === 'conflict' || pending?.status === 'rejected') throw new Error(`Return is saved on this device and needs review: ${pending.lastError || 'server validation failed.'}`);
      setMessage(pending ? 'Return saved on this device. It will sync when connected.' : 'Return synchronized successfully.');
      setQuantities({}); setRestock({}); setReason(''); setNotes('');
      if (!pending) window.location.reload();
    } catch (error) { setMessage(error instanceof Error && error.message !== 'Failed to fetch' ? error.message : 'The return could not be confirmed. Retry without changing the details, or check invoice history first.'); }
    finally { submitting.current = false; setBusy(false); }
  }

  if (!availableMethods.length) return <p id="return-items" className="setup-note">{cashTenderExists && !cashAvailable ? <>A cash refund requires an open session for this division. <a href="/dashboard/cash-registers">Open a cash register session</a>. </> : null}No refundable payment tender remains. Customer credit may still be available if the invoice has a customer.</p>;
  return <section id="return-items" className="form-panel no-print"><div className="form-panel-head"><div><h2>Returns and refunds</h2><p>Restocked items return to inventory at their original sale cost. Refund limits and returned quantities are checked by the server.</p></div><button type="button" className="outline-button" onClick={() => setOpen(value => !value)}>{open ? 'Close' : 'Start return'}</button></div>{open && <form className="entity-form" onSubmit={submit}>
    <div className="full-field table-wrap" tabIndex={0} role="region" aria-label="Scrollable sales return items"><table><thead><tr><th>Invoice line</th><th>Sold</th><th>Returned</th><th>Return quantity</th><th>Restock</th></tr></thead><tbody>{lines.map(line => <tr key={line.lineIndex}><td>{line.name}<small>{line.sku} · LKR {line.netAmount}</small></td><td>{line.soldQuantity}</td><td>{returned[line.lineIndex] ?? line.returnedQuantity}</td><td><input aria-label={`Return quantity for ${line.name}`} type="number" min="0" max={remainingQuantity(line)} step={String(10 ** -line.precision)} value={quantities[line.lineIndex] || ''} onChange={event => setQuantities(rows => ({ ...rows, [line.lineIndex]: event.target.value }))}/></td><td>{line.trackStock ? <label><input aria-label={`Restock ${line.name}`} type="checkbox" checked={restock[line.lineIndex] !== false} onChange={event => setRestock(rows => ({ ...rows, [line.lineIndex]: event.target.checked }))}/> Restock</label> : '—'}</td></tr>)}</tbody></table></div>
    <div className="full-field"><button type="button" className="outline-button" onClick={() => setQuantities(Object.fromEntries(lines.map(line => [line.lineIndex, remainingQuantity(line)])))}>Use all remaining quantities</button>
      <p className="purchase-hint">Review the quantities and refund method before recording. A full return keeps the original invoice and records the correction separately.</p></div>
    <label>Refund as<select value={method} onChange={event => setMethod(event.target.value as Tender)}>{availableMethods.filter(row => row !== 'customer_credit').map(value => { const tender = tenders.find(row => row.method === value); return tender ? <option key={value} value={value}>{value === 'cash' ? `cash · ${cashSession?.registerName}` : value === 'cheque' ? 'Cheque' : value.replaceAll('_', ' ')} · up to LKR {tender.available}</option> : null; })}{customerId && <option value="customer_credit">Customer credit</option>}</select>{cashTenderExists && !cashAvailable && <small>A cash refund needs an open session for this division. <a href="/dashboard/cash-registers">Open a cash register session</a>.</small>}{method === 'cash' && <small>Record this only when returning the cash. It posts to {cashSession?.registerName} and requires a live connection.</small>}{(method === 'card' || method === 'bank_transfer' || method === 'cheque') && <small>This records an unverified refund for reconciliation only. It does not send money to the customer.</small>}</label>
    <label>Reason<input value={reason} onChange={event => setReason(event.target.value)} required minLength={2} maxLength={240}/></label><label className="full-field">Notes<textarea value={notes} onChange={event => setNotes(event.target.value)} maxLength={500}/></label>
    <button className="primary-link form-submit full-field" disabled={busy}>{busy ? 'Recording return…' : 'Record return'}</button>{message && <p role="status" className="sync-notice full-field">{message}</p>}
  </form>}</section>;
}
