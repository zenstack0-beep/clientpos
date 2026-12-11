'use client';

import Link from 'next/link';
import { useState, type FormEvent } from 'react';

export type ServiceLocationRow = {
  id: string; customerId: string; customerName: string; name: string; address: string; contactName: string;
  contactPhone: string; accessNotes: string; active: boolean; revision: number; createdAt: string; updatedAt: string;
};
type CustomerOption = { id: string; name: string; phone: string };

export function ServiceLocationWorkspace({ initialLocations, customers }: { initialLocations: ServiceLocationRow[]; customers: CustomerOption[] }) {
  const [locations, setLocations] = useState(initialLocations);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');

  async function create(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    setBusy(true); setMessage('');
    const form = event.currentTarget, data = new FormData(form);
    const command = {
      locationId: crypto.randomUUID(), eventId: crypto.randomUUID(), customerId: String(data.get('customerId') || ''),
      name: String(data.get('name') || ''), address: String(data.get('address') || ''), contactName: String(data.get('contactName') || ''),
      contactPhone: String(data.get('contactPhone') || ''), accessNotes: String(data.get('accessNotes') || '')
    };
    try {
      const response = await fetch('/api/service/locations', { method: 'POST', headers: { 'Content-Type': 'application/json' }, credentials: 'same-origin', body: JSON.stringify(command) });
      const body = await response.json().catch(() => ({})) as { location?: ServiceLocationRow; error?: string };
      if (!response.ok || !body.location) { setMessage(body.error || 'The location was not saved.'); return; }
      setLocations(current => [...current, body.location!].sort((a, b) => a.customerName.localeCompare(b.customerName) || a.name.localeCompare(b.name)));
      form.reset(); setMessage('Customer location saved.');
    } catch { setMessage('Could not reach the server. Reconnect and retry.'); }
    finally { setBusy(false); }
  }

  async function update(location: ServiceLocationRow, changes: Record<string, unknown>) {
    if (busy) return;
    setBusy(true); setMessage('');
    const command = { locationId: location.id, eventId: crypto.randomUUID(), expectedRevision: location.revision, ...changes };
    try {
      const response = await fetch(`/api/service/locations/${location.id}`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, credentials: 'same-origin', body: JSON.stringify(command) });
      const body = await response.json().catch(() => ({})) as { location?: ServiceLocationRow; error?: string };
      if (!response.ok || !body.location) { setMessage(body.error || 'The location change was not saved.'); return; }
      setLocations(current => current.map(row => row.id === location.id ? body.location! : row)); setMessage('Customer location updated.');
    } catch { setMessage('Could not reach the server. Reconnect and retry.'); }
    finally { setBusy(false); }
  }

  return <>
    {message && <p className="form-message" role="status">{message}</p>}
    <section className="form-panel">
      <div className="form-panel-head"><div><h3>Add a customer location</h3><p>Each location is stored separately from the shared customer profile.</p></div><Link className="outline-button" href="/dashboard/customers">Customer directory</Link></div>
      <form className="service-create-form" onSubmit={event => void create(event)}>
        <label>Customer<select name="customerId" required defaultValue=""><option value="" disabled>Select a customer</option>{customers.map(customer => <option value={customer.id} key={customer.id}>{customer.name}{customer.phone ? ` · ${customer.phone}` : ''}</option>)}</select></label>
        <label>Location name<input name="name" required minLength={2} maxLength={100} placeholder="Lobby aquarium"/></label>
        <label className="service-wide">Service address<textarea name="address" required minLength={4} maxLength={500} placeholder="Street, city, building or site details"/></label>
        <label>On-site contact<input name="contactName" maxLength={120} placeholder="Contact name"/></label>
        <label>Contact phone<input name="contactPhone" maxLength={40} placeholder="Telephone number"/></label>
        <label className="service-wide">Access notes<textarea name="accessNotes" maxLength={500} placeholder="Entry instructions and site access notes"/></label>
        <button className="primary-button" disabled={busy || !customers.length}>{busy ? 'Saving…' : 'Save location'}</button>
        {!customers.length && <p className="table-empty">Create the shared customer record first.</p>}
      </form>
    </section>
    <section className="service-job-list">
      <header><div><h2>Saved locations</h2><p>{locations.length} location{locations.length === 1 ? '' : 's'}</p></div></header>
      {!locations.length && <p className="table-empty">No service locations yet.</p>}
      {locations.map(location => <article className="service-job-card service-contract-card" key={location.id}>
        <header className="service-job-head"><div><span className="service-job-number">{location.customerName}</span><h3>{location.name}</h3><p>{location.address}</p></div><span className={`service-job-status ${location.active ? 'status-active' : 'status-cancelled'}`}>{location.active ? 'Active' : 'Inactive'}</span></header>
        <form className="service-update-form" onSubmit={event => { event.preventDefault(); const data = new FormData(event.currentTarget); void update(location, { name: String(data.get('name') || ''), address: String(data.get('address') || ''), contactName: String(data.get('contactName') || ''), contactPhone: String(data.get('contactPhone') || ''), accessNotes: String(data.get('accessNotes') || '') }); }}>
          <label>Location name<input name="name" defaultValue={location.name} required minLength={2} maxLength={100}/></label>
          <label>On-site contact<input name="contactName" defaultValue={location.contactName} maxLength={120}/></label>
          <label>Contact phone<input name="contactPhone" defaultValue={location.contactPhone} maxLength={40}/></label>
          <label className="service-wide">Service address<textarea name="address" defaultValue={location.address} required minLength={4} maxLength={500}/></label>
          <label className="service-wide">Access notes<textarea name="accessNotes" defaultValue={location.accessNotes} maxLength={500}/></label>
          <div className="service-action-row"><button className="primary-button" disabled={busy || !location.active}>{busy ? 'Saving…' : 'Save changes'}</button><button className="outline-button" type="button" disabled={busy} onClick={() => void update(location, { active: !location.active })}>{location.active ? 'Deactivate location' : 'Reactivate location'}</button></div>
        </form>
      </article>)}
    </section>
  </>;
}
