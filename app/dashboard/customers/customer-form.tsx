'use client';

import { useState, type FormEvent } from 'react';
import { useRouter } from 'next/navigation';
import { commitOfflineOperation } from '@/lib/offline/outbox';
import { getLocalDatabase } from '@/lib/offline/database';
import { syncPendingOperations } from '@/lib/offline/sync-client';

export function CustomerForm({ userId }: { userId: string }) {
  const [open, setOpen] = useState(false), [error, setError] = useState(''), [notice, setNotice] = useState(''), [busy, setBusy] = useState(false);
  const router = useRouter();
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); setBusy(true); setError('');
    const form = event.currentTarget;
    const data = new FormData(form), record = Object.fromEntries(data.entries());
    const recordId = crypto.randomUUID(), operationId = crypto.randomUUID();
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
      form.reset(); setOpen(false); setNotice(pending ? 'Saved on this device. It will sync when the connection returns.' : 'Customer saved and synchronized.');
      if (!pending) router.refresh();
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'Customer could not be saved.'); }
    finally { setBusy(false); }
  }
  return <section className="form-panel"><div className="form-panel-head"><div><h3>Customer directory</h3><p>Contact details are shared across divisions.</p>{notice && <p className="sync-notice" role="status">{notice}</p>}</div><button type="button" className="outline-button" onClick={() => setOpen(!open)}>{open ? 'Close' : 'Add customer'}</button></div>{open && <form className="entity-form" onSubmit={submit}><label>Customer name<input name="name" required maxLength={120}/></label><label>Phone<input name="phone" maxLength={40}/></label><label>Email<input name="email" type="email" maxLength={254}/></label><label>Account type<select name="type"><option value="retail">Retail</option><option value="wholesale">Wholesale</option></select></label><label>Credit limit<input name="creditLimit" type="number" min="0" step="0.01" defaultValue="0.00"/></label><label className="full-field">Address<textarea name="address" rows={2} maxLength={500}/></label>{error && <p className="form-error full-field" role="alert">{error}</p>}<button className="primary-link form-submit full-field" disabled={busy}>{busy ? 'Saving…' : 'Save customer'}</button></form>}</section>;
}
