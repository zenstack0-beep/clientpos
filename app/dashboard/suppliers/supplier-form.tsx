'use client';

import { useState, type FormEvent } from 'react';
import { useRouter } from 'next/navigation';

export function SupplierForm() {
  const router = useRouter();
  const [open, setOpen] = useState(false), [busy, setBusy] = useState(false), [error, setError] = useState(''), [notice, setNotice] = useState('');
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); setBusy(true); setError('');
    const form = event.currentTarget;
    try {
      const response = await fetch('/api/suppliers', { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(Object.fromEntries(new FormData(form).entries())) });
      const result = await response.json() as { error?: string };
      if (!response.ok) throw new Error(result.error || 'Supplier could not be saved.');
      form.reset(); setOpen(false); setNotice('Supplier saved.'); router.refresh();
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'Supplier could not be saved.'); }
    finally { setBusy(false); }
  }
  return <section className="form-panel"><div className="form-panel-head"><div><h3>Supplier directory</h3><p>Suppliers are shared by the shop, farm and service divisions.</p>{notice && <p className="sync-notice" role="status">{notice}</p>}</div><button type="button" className="outline-button" onClick={() => setOpen(!open)}>{open ? 'Close' : 'Add supplier'}</button></div>{open && <form className="entity-form" onSubmit={submit}><label>Supplier name<input name="name" required maxLength={120}/></label><label>Company<input name="companyName" maxLength={160}/></label><label>Phone<input name="phone" maxLength={40}/></label><label>Email<input name="email" type="email" maxLength={254}/></label><label className="full-field">Address<textarea name="address" rows={2} maxLength={500}/></label><label className="full-field">Notes<textarea name="notes" rows={2} maxLength={500}/></label>{error && <p className="form-error full-field" role="alert">{error}</p>}<button className="primary-link form-submit full-field" disabled={busy}>{busy ? 'Saving…' : 'Save supplier'}</button></form>}</section>;
}
