'use client';

import { useRef, useState, type FormEvent } from 'react';
import { useRouter } from 'next/navigation';
import { cashSessionDeviceHeaders } from '@/lib/offline/sync-client';
import styles from './bill-document.module.css';

export function VoidSaleForm({ saleId, invoiceNumber, userId, cashSessionId, hadCash, hadAdvance, registerName }: {
  saleId: string; invoiceNumber: string; userId: string; cashSessionId?: string; hadCash: boolean; hadAdvance: boolean; registerName?: string;
}) {
  const router = useRouter();
  const request = useRef<{ reason: string; reversalId: string } | null>(null);
  const submitting = useRef(false);
  const [reason, setReason] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState(false);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (submitting.current || saved) return;
    if (!navigator.onLine) { setError('Reconnect before voiding an invoice. Nothing is queued offline.'); return; }
    const why = reason.trim();
    if (why.length < 3) { setError('Enter a reason for voiding this invoice.'); return; }
    const existing = request.current;
    const reversalId = existing?.reason === why ? existing.reversalId : crypto.randomUUID();
    request.current = { reason: why, reversalId };
    submitting.current = true;
    setBusy(true); setError('');
    try {
      const response = await fetch(`/api/sales/${saleId}/void`, {
        method: 'POST', headers: { 'Content-Type': 'application/json', ...(cashSessionId ? cashSessionDeviceHeaders(userId) : {}) },
        credentials: 'same-origin', body: JSON.stringify({ reversalId, reason: why, ...(cashSessionId ? { cashSessionId } : {}) })
      });
      const body = await response.json().catch(() => null);
      if (!response.ok || !body?.reversal) throw new Error(body?.error || 'Could not confirm the void. Retry without changing the reason or refresh the invoice.');
      setSaved(true);
      router.refresh();
    } catch (cause) {
      setError(cause instanceof Error && cause.message !== 'Failed to fetch' ? cause.message : 'Could not confirm the void. Retry without changing the reason or refresh the invoice.');
    } finally {
      setBusy(false);
      submitting.current = false;
    }
  }

  return <details className={styles.voidAction}>
    <summary className="outline-button bw-ui-danger">Void sale</summary>
    <form className={styles.voidForm} onSubmit={event => void submit(event)}>
      <strong>Void {invoiceNumber}?</strong>
      <p>The original invoice stays in history. Tracked stock is restored and the accounting and any unpaid balance are reversed.</p>
      {hadCash && <p>Only confirm when you are handing back the actual cash. The payout is recorded in {registerName || 'your current drawer'}; previous drawers are unchanged.</p>}
      {hadAdvance && <p>Customer advance used on this invoice is restored to that customer’s account. It is not a cash refund.</p>}
      <label>Reason<input required minLength={3} maxLength={240} value={reason} onChange={event => setReason(event.target.value)}/></label>
      <label className={styles.voidConfirm}><input required type="checkbox"/> I understand this reverses the entire invoice.</label>
      <button className="outline-button bw-ui-danger" type="submit" disabled={busy || saved}>{busy ? 'Voiding…' : saved ? 'Voided' : 'Confirm void'}</button>
      {error && <p role="alert" className="form-error">{error}</p>}
    </form>
  </details>;
}
