'use client';

import { useEffect, useRef, useState, type FormEvent } from 'react';
import { useRouter } from 'next/navigation';
import type { CustomerRow } from './customer-table';

export function CustomerEdit({ customer, onClose }: { customer: CustomerRow; onClose: () => void }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [confirmArchive, setConfirmArchive] = useState(false);
  const archived = customer.active === false;
  const editor = useRef<HTMLElement>(null);
  useEffect(() => { editor.current?.focus(); }, []);

  async function update(payload: object) {
    setBusy(true); setError('');
    try {
      const response = await fetch(`/api/customers/${encodeURIComponent(customer.id)}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...payload, revision: customer.revision })
      });
      if (!response.ok) {
        const result = await response.json().catch(() => null);
        throw new Error(result?.error || 'Customer update could not be saved.');
      }
      router.refresh();
      onClose();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Customer update could not be confirmed. Refresh before trying again.');
    } finally {
      setBusy(false);
    }
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const values = new FormData(event.currentTarget);
    void update({ action: 'edit', customer: Object.fromEntries(values) });
  }

  return <section ref={editor} tabIndex={-1} aria-label="Customer editor" className="form-panel">
    <div className="form-panel-head"><div><h3>Edit {customer.name}</h3><p>Updates apply to the customer directory. Existing receipts and ledger entries are kept.</p></div></div>
    <form className="entity-form" onSubmit={submit}>
      <label>Customer name<input name="name" required maxLength={120} defaultValue={customer.name}/></label>
      <label>Phone<input name="phone" maxLength={40} defaultValue={customer.phone}/></label>
      <label>Email<input name="email" type="email" maxLength={254} defaultValue={customer.email}/></label>
      <label>Account type<select name="type" defaultValue={customer.type}><option value="retail">Retail</option><option value="wholesale">Wholesale</option></select></label>
      <label>Credit limit<input name="creditLimit" type="number" min="0" step="0.01" required defaultValue={customer.creditLimit}/></label>
      <label className="full-field">Address<textarea name="address" rows={2} maxLength={500} defaultValue={customer.address}/></label>
      {error && <p className="form-error full-field" role="alert">{error}</p>}
      <button className="primary-link form-submit" type="submit" disabled={busy || confirmArchive}>Save changes</button>
      <button className="outline-button" type="button" onClick={onClose} disabled={busy}>Close editor</button>
      {!confirmArchive && <button className="outline-button" type="button" disabled={busy} onClick={() => archived ? void update({ action: 'restore' }) : setConfirmArchive(true)}>{archived ? 'Restore customer' : 'Archive customer'}</button>}
      {confirmArchive && <div className="full-field"><p>Archive this customer? They will no longer appear on new sales. Past records and outstanding payments will remain available.</p>
        <button className="outline-button" type="button" disabled={busy} onClick={() => void update({ action: 'archive' })}>Confirm archive</button>
        <button className="outline-button" type="button" disabled={busy} onClick={() => setConfirmArchive(false)}>Keep active</button>
      </div>}
    </form>
  </section>;
}
