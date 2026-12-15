'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import type { FinancialRecordKind } from '@/modules/accounting/record-void';

export function FinancialVoidAction({ kind, id }: { kind: FinancialRecordKind; id: string }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState('');
  const [pending, setPending] = useState(false);
  const [voided, setVoided] = useState(false);
  const [error, setError] = useState('');
  async function confirm() {
    if (pending || voided || !reason.trim()) return;
    setPending(true);
    setError('');
    try {
      const response = await fetch('/api/financial-records/void', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ kind, id, reason: reason.trim() })
      });
      if (!response.ok) throw new Error((await response.json().catch(() => null))?.error || 'Could not confirm the void.');
      setVoided(true);
      setOpen(false);
      router.refresh();
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'Could not confirm the void.');
    } finally {
      setPending(false);
    }
  }
  if (voided) return <span role="status">Voided</span>;
  if (!open) return <button type="button" className="outline-button" onClick={() => setOpen(true)}>Void record</button>;
  return <div>
    <label>Reason for voiding<input value={reason} maxLength={300} onChange={event => setReason(event.target.value)} disabled={pending}/></label>
    <small>The original stays in history but no longer counts in reports. This does not refund or move money. If needed, enter a corrected record afterwards.</small>
    {error && <p className="form-error" role="alert">{error}</p>}
    <button type="button" className="outline-button" disabled={pending} onClick={() => { setOpen(false); setError(''); }}>Cancel</button>
    <button type="button" className="outline-button bw-ui-danger" disabled={pending || !reason.trim()} onClick={() => void confirm()}>{pending ? 'Voiding…' : 'Confirm void'}</button>
  </div>;
}
