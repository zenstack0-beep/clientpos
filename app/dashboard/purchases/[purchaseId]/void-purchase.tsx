'use client';

import { useEffect, useRef, useState, type FormEvent } from 'react';
import { useRouter } from 'next/navigation';
import styles from '../purchase-layout.module.css';

export function VoidPurchase({ purchaseId, purchaseNumber, divisionId, lines }: {
  purchaseId: string; purchaseNumber: string; divisionId: string; lines: Array<{ lineIndex: number; quantity: string }>;
}) {
  const router = useRouter();
  const dialog = useRef<HTMLDialogElement>(null), running = useRef(false);
  const retry = useRef<{ reason: string; id: string } | null>(null);
  const [open, setOpen] = useState(false), [busy, setBusy] = useState(false);
  const [reason, setReason] = useState(''), [error, setError] = useState(''), [notice, setNotice] = useState('');
  useEffect(() => {
    if (!open) return;
    const current = dialog.current;
    current?.showModal();
    return () => current?.close();
  }, [open]);
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (running.current) return;
    if (!navigator.onLine) { setError('Connect to the internet to void this purchase.'); return; }
    const trimmed = reason.trim();
    if (trimmed.length < 2) { setError('Enter a reason for voiding this purchase.'); return; }
    if (retry.current?.reason !== trimmed) retry.current = { reason: trimmed, id: crypto.randomUUID() };
    running.current = true; setBusy(true); setError('');
    try {
      const response = await fetch('/api/purchases/' + encodeURIComponent(purchaseId) + '/returns', {
        method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ returnId: retry.current.id, purchaseId, divisionId, lines, refundMethod: 'supplier_credit', voidPurchase: true, reason: trimmed, originMode: 'online' })
      });
      const data = await response.json() as { purchaseReturn?: { returnNumber: string }; error?: string };
      if (!response.ok) throw Error(data.error || 'Unable to void this purchase.');
      setNotice('Purchase voided. Reversal ' + (data.purchaseReturn?.returnNumber || 'recorded') + '.');
      setOpen(false); router.refresh();
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'Could not confirm the void. Check the purchase before trying again.'); }
    finally { running.current = false; setBusy(false); }
  }
  return <>{!notice && <button type="button" className={`${styles.danger} outline-button bw-ui-danger`} onClick={() => { setError(''); setOpen(true); }}>Void purchase</button>}
    {notice && <span role="status" className="sync-notice">{notice}</span>}
    {open && <dialog ref={dialog} className={styles.dialog} aria-labelledby="void-purchase-title" onCancel={event => { event.preventDefault(); if (!busy) setOpen(false); }}>
      <form onSubmit={submit} className={styles.voidForm}>
        <h2 id="void-purchase-title">Void purchase {purchaseNumber}?</h2>
        <p>This removes the received stock, reverses the open payable, and keeps any paid amount as supplier credit. The original invoice and reversal remain on record. Items sold, used or moved after receipt block a void, even after restocking.</p>
        <label>Reason<textarea required minLength={2} maxLength={240} value={reason} onChange={e => setReason(e.target.value)} rows={3}/></label>
        {error && <p role="alert" className="form-error">{error}</p>}
        <div className={styles.invoiceActions}><button type="button" className="outline-button" disabled={busy} onClick={() => setOpen(false)}>Cancel</button><button type="submit" className={`${styles.danger} outline-button bw-ui-danger`} disabled={busy}>{busy ? 'Voiding…' : 'Confirm void'}</button></div>
      </form>
    </dialog>}
  </>;
}
