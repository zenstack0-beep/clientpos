'use client';

import { useState, type FormEvent } from 'react';

type Tank = { id: string; name: string; currentFishCount: number; status: string };
type Batch = { id: string; tankId?: string; batchCode: string; species: string; remainingQuantity: string; status: string };
type Attempt = { eventId: string; reason: string; expectedBatches: { id: string; remainingQuantity: string }[] };

export function ClearTankPanel({ tanks, batches, online, disabled }: { tanks: Tank[]; batches: Batch[]; online: boolean; disabled: boolean }) {
  const [tankId, setTankId] = useState('');
  const [attempt, setAttempt] = useState<Attempt | null>(null);
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const occupied = tanks.filter(tank => tank.status === 'active' && tank.currentFishCount > 0);
  const selected = occupied.find(tank => tank.id === tankId);
  const rows = batches.filter(batch => batch.tankId === tankId && batch.status === 'active');
  const matches = Boolean(selected && rows.length && rows.length <= 200 &&
    rows.every(row => /^\d{1,10}$/.test(row.remainingQuantity) && Number(row.remainingQuantity) > 0) &&
    rows.reduce((sum, row) => sum + Number(row.remainingQuantity), 0) === selected.currentFishCount);
  const locked = busy || disabled || !online;

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (locked || !selected || (!matches && !attempt)) return;
    const reason = String(new FormData(event.currentTarget).get('reason') || '').trim();
    if (!attempt && reason.length < 3) { setMessage('Enter the removal reason or destination.'); return; }
    const payload = attempt || {
      eventId: crypto.randomUUID(), reason,
      expectedBatches: rows.map(({ id, remainingQuantity }) => ({ id, remainingQuantity })),
    };
    setAttempt(payload);
    setBusy(true);
    setMessage('');
    try {
      const response = await fetch('/api/farm/tanks/' + encodeURIComponent(tankId) + '/clear', {
        method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload),
      });
      const result = await response.json();
      if (!response.ok) {
        if (response.status < 500) { setAttempt(null); setMessage(result.error || 'Removal was not saved.'); return; }
        throw new Error('Removal could not be confirmed.');
      }
      const url = new URL(window.location.href);
      url.searchParams.set('stockTank', tankId);
      url.hash = 'farm-entry';
      window.location.assign(url.href);
    } catch {
      setMessage('Removal could not be confirmed. Retry the same request or reload and check Tank history.');
    } finally { setBusy(false); }
  }

  return <section className="form-panel">
    <div className="form-panel-head"><div><h3>Clear a tank for a new batch</h3><p>Record fish already removed from the tracked farm stock. Use Farm Sale or Mortality instead if that is what happened. Tank and batch history stay intact.</p></div></div>
    <form className="record-form" onSubmit={event => void submit(event)}>
      <label>Occupied tank / pond<select required value={tankId} disabled={locked || Boolean(attempt)} onChange={event => {setMessage(''); setTankId(event.target.value);}}>
        <option value="">Choose a tank or pond</option>{occupied.map(tank => <option key={tank.id} value={tank.id}>{tank.name} · {tank.currentFishCount} fish</option>)}
      </select></label>
      {!occupied.length && <p>No occupied active tanks. Register a new batch in an empty active tank below.</p>}
      {selected && <>
        <p>Removing all {selected.currentFishCount} tracked fish from {selected.name}:</p>
        <ul>{rows.map(row => <li key={row.id}>{row.batchCode} · {row.species} · {row.remainingQuantity} fish</li>)}</ul>
        {!matches && <p role="alert">The batch counts do not match or there are too many batches. Reload and review before clearing.</p>}
        <label>Reason or destination<textarea name="reason" required minLength={3} maxLength={200} readOnly={busy || Boolean(attempt)} placeholder="Where the fish went or why they were removed"/></label>
        <button className="primary-button" disabled={locked || (!matches && !attempt)}>{busy ? 'Saving…' : attempt ? 'Retry same removal' : 'Confirm removal and clear tank'}</button>
        {attempt ? <button type="button" className="secondary-button" disabled={busy} onClick={() => window.location.reload()}>Reload and check history</button> : <button type="button" className="secondary-button" disabled={busy} onClick={() => { setMessage(''); setTankId(''); }}>Cancel</button>}
      </>}
      {!online && <p>Connect to the internet to clear a tank.</p>}
      {message && <p role="alert" className="form-message">{message}</p>}
    </form>
  </section>;
}
