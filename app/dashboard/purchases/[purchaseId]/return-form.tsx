'use client';

import { useState } from 'react';
import { availablePurchaseRefundTenders } from '@/modules/purchasing/refund-method';
import { commitOfflineOperation } from '@/lib/offline/outbox';
import { getLocalDatabase } from '@/lib/offline/database';
import { cashSessionDeviceHeaders, syncPendingOperations } from '@/lib/offline/sync-client';

type ReturnLine = { lineIndex: number; name: string; sku: string; receivedQuantity: string; returnedQuantity: string; totalCost: string; precision: number };
type RefundMethod = 'cash' | 'bank_transfer' | 'supplier_credit';

export function PurchaseReturnForm({ purchaseId, divisionId, userId, lines, tenders, activeCashSession }: {
  purchaseId: string; divisionId: string; userId: string; lines: ReturnLine[];
  tenders: Array<{ method: 'cash' | 'bank_transfer'; available: string }>;
  activeCashSession?: { id: string; divisionId: string };
}) {
  const availableTenders = availablePurchaseRefundTenders(tenders);
  const [open, setOpen] = useState(false), [selectedMethod, setMethod] = useState<RefundMethod>(availableTenders[0]?.method || 'supplier_credit');
  const method = selectedMethod === 'supplier_credit' || availableTenders.some(row => row.method === selectedMethod)
    ? selectedMethod : 'supplier_credit';
  const [quantities, setQuantities] = useState<Record<number, string>>({}), [reason, setReason] = useState(''), [notes, setNotes] = useState('');
  const [returned, setReturned] = useState<Record<number, number>>(() => Object.fromEntries(lines.map(line => [line.lineIndex, Number(line.returnedQuantity)])));
  const [busy, setBusy] = useState(false), [message, setMessage] = useState('');

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault(); setBusy(true); setMessage('');
    const items = lines.map(line => ({ lineIndex: line.lineIndex, quantity: quantities[line.lineIndex] || '0' })).filter(row => Number(row.quantity) > 0);
    if (!items.length) { setBusy(false); setMessage('Enter a return quantity for at least one purchase line.'); return; }
    if (method === 'cash' && (!activeCashSession || activeCashSession.divisionId !== divisionId)) { setBusy(false); setMessage('Open a cash register session in the purchase division before receiving a cash refund.'); return; }
    if (method === 'cash' && !navigator.onLine) { setBusy(false); setMessage('Cash purchase refunds must be recorded while connected to the internet.'); return; }
    const returnId = crypto.randomUUID(), operationId = crypto.randomUUID();
    const record = { returnId, purchaseId, divisionId, lines: items, refundMethod: method, ...(method === 'cash' && activeCashSession ? { cashSessionId: activeCashSession.id } : {}), reason, notes, originMode: navigator.onLine ? 'online' : 'offline', occurredAt: new Date().toISOString() };
    try {
      if (!navigator.onLine) {
        await commitOfflineOperation({ operation: { operationId, createdByUserId: userId, schemaVersion: 1, kind: 'purchase.return', divisionId, payload: { recordId: returnId, record } }, projections: [{ collection: 'purchase_returns', id: returnId, divisionId, serverRevision: 0, updatedAt: Date.now(), data: { id: returnId, purchaseId, refundMethod: method, lines: items, status: 'pending-sync' } }] });
        setReturned(current => ({ ...current, ...Object.fromEntries(items.map(line => [line.lineIndex, (current[line.lineIndex] || 0) + Number(line.quantity)])) }));
        window.dispatchEvent(new CustomEvent('bw-outbox-pending'));
      } else {
        const response = await fetch(`/api/purchases/${purchaseId}/returns`, { method: 'POST', headers: { 'Content-Type': 'application/json', ...(record.refundMethod === 'cash' ? cashSessionDeviceHeaders(userId) : {}) }, credentials: 'same-origin', body: JSON.stringify(record) });
        const result = await response.json();
        if (!response.ok) throw new Error(result.error || 'Return could not be recorded.');
        setMessage(`Return ${result.purchaseReturn.returnNumber} recorded for LKR ${result.purchaseReturn.refundAmount}.`);
        setBusy(false); window.location.reload(); return;
      }
      if (navigator.onLine) await syncPendingOperations(userId);
      const pending = await getLocalDatabase().outbox.get(operationId);
      if (pending?.status === 'conflict' || pending?.status === 'rejected') throw new Error(`Return is saved on this device and needs review: ${pending.lastError || 'server validation failed.'}`);
      setMessage(pending ? 'Return saved on this device. It will sync when connected.' : 'Return synchronized successfully.');
      setQuantities({}); setReason(''); setNotes('');
      if (!pending) window.location.reload();
    } catch (error) { setMessage(error instanceof Error ? error.message : 'Return could not be saved.'); }
    finally { setBusy(false); }
  }

  if (!lines.some(line => Number(line.receivedQuantity) > Number(returned[line.lineIndex] ?? line.returnedQuantity))) return <p className="setup-note">All quantities on this purchase have already been returned.</p>;
  return <section className="form-panel no-print"><div className="form-panel-head"><div><h2>Supplier purchase return</h2><p>Returned quantities are removed from available stock at current carrying value. Supplier credits reduce payable first, then increase supplier advance.</p></div><button type="button" className="outline-button" onClick={() => setOpen(value => !value)}>{open ? 'Close' : 'Start return'}</button></div>{open && <form className="entity-form" onSubmit={submit}>
    <div className="full-field table-wrap" tabIndex={0} role="region" aria-label="Scrollable purchase return items"><table><thead><tr><th>Purchase line</th><th>Received</th><th>Returned</th><th>Return quantity</th></tr></thead><tbody>{lines.map(line => <tr key={line.lineIndex}><td>{line.name}<small>{line.sku} · LKR {line.totalCost}</small></td><td>{line.receivedQuantity}</td><td>{returned[line.lineIndex] ?? line.returnedQuantity}</td><td><input aria-label={`Return quantity for ${line.name}`} type="number" min="0" max={String(Math.max(0, Number(line.receivedQuantity) - (returned[line.lineIndex] ?? Number(line.returnedQuantity))))} step={String(10 ** -line.precision)} value={quantities[line.lineIndex] || ''} onChange={event => setQuantities(rows => ({ ...rows, [line.lineIndex]: event.target.value }))}/></td></tr>)}</tbody></table></div>
    <label>Refund as<select value={method} onChange={event => setMethod(event.target.value as RefundMethod)}>{availableTenders.map(row => <option key={row.method} value={row.method}>{row.method.replaceAll('_', ' ')} · up to LKR {row.available}</option>)}<option value="supplier_credit">Supplier credit</option></select></label>
    {method === 'cash' && <p className={!activeCashSession || activeCashSession.divisionId !== divisionId ? 'form-error full-field' : 'purchase-hint full-field'} role={!activeCashSession || activeCashSession.divisionId !== divisionId ? 'alert' : undefined}>{!activeCashSession || activeCashSession.divisionId !== divisionId ? 'Open a cash register session in this division before receiving a cash refund.' : 'The cash refund will be added to this drawer session and must be recorded while online.'}</p>}
    <label>Reason<input value={reason} onChange={event => setReason(event.target.value)} required minLength={2} maxLength={240}/></label><label className="full-field">Notes<textarea value={notes} onChange={event => setNotes(event.target.value)} maxLength={500}/></label>
    <button className="primary-link form-submit full-field" disabled={busy}>{busy ? 'Recording return…' : 'Record return'}</button>{message && <p role="status" className="sync-notice full-field">{message}</p>}
  </form>}</section>;
}
