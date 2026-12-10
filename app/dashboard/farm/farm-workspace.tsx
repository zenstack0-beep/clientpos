'use client';

import { useState } from 'react';
import { commitOfflineOperation } from '@/lib/offline/outbox';

type Batch = { id: string; batchCode: string; species: string; tankLabel: string; producedQuantity: string; remainingQuantity: string; costingStatus: string; status: string; occurredAt: string };
type Event = { id: string; type: string; batchId: string; quantity: string; reason?: string; notes: string; occurredAt: string };

export function FarmWorkspace({ initialBatches, initialEvents, userId }: { initialBatches: Batch[]; initialEvents: Event[]; userId: string }) {
  const [batches, setBatches] = useState(initialBatches);
  const [events, setEvents] = useState(initialEvents);
  const [kind, setKind] = useState<'farm.production' | 'farm.mortality'>('farm.production');
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);

  async function save(formData: FormData) {
    setBusy(true); setMessage('');
    try {
      const now = new Date().toISOString();
      const record = kind === 'farm.production' ? {
        batchId: crypto.randomUUID(), divisionId: 'fish-farm', batchCode: String(formData.get('batchCode') || ''), species: String(formData.get('species') || ''), tankLabel: String(formData.get('tankLabel') || ''), quantity: String(formData.get('quantity') || ''), notes: String(formData.get('notes') || ''), occurredAt: now, originMode: navigator.onLine ? 'online' : 'offline'
      } : {
        eventId: crypto.randomUUID(), divisionId: 'fish-farm', batchId: String(formData.get('batchId') || ''), quantity: String(formData.get('quantity') || ''), reason: String(formData.get('reason') || ''), notes: String(formData.get('notes') || ''), occurredAt: now, originMode: navigator.onLine ? 'online' : 'offline'
      };
      const id = kind === 'farm.production' ? (record as { batchId: string }).batchId : (record as { eventId: string }).eventId;
      if (!navigator.onLine) {
        if (kind === 'farm.mortality') {
          const mortality = record as { batchId: string; quantity: string };
          const batch = batches.find(row => row.id === mortality.batchId);
          if (!batch || Number(batch.remainingQuantity) < Number(mortality.quantity)) throw new Error('The locally loaded batch does not have enough fish for this mortality record.');
          const updated = { ...batch, remainingQuantity: String(Number(batch.remainingQuantity) - Number(mortality.quantity)) };
          setBatches(rows => rows.map(row => row.id === updated.id ? updated : row));
          await commitOfflineOperation({ operation: { operationId: crypto.randomUUID(), createdByUserId: userId, schemaVersion: 1, kind, divisionId: 'fish-farm', payload: { recordId: id, record } }, projections: [{ collection: 'fish_batches', id: updated.id, divisionId: 'fish-farm', serverRevision: 0, updatedAt: Date.now(), data: updated }, { collection: 'farm_events', id, divisionId: 'fish-farm', serverRevision: 0, updatedAt: Date.now(), data: record }] });
        } else {
          const production = record as { batchId: string; batchCode: string; species: string; tankLabel: string; quantity: string };
          const batch = { id: production.batchId, batchCode: production.batchCode, species: production.species, tankLabel: production.tankLabel, producedQuantity: production.quantity, remainingQuantity: production.quantity, costingStatus: 'pending-accounting-policy', status: 'active', occurredAt: now };
          setBatches(rows => [batch, ...rows]);
          await commitOfflineOperation({ operation: { operationId: crypto.randomUUID(), createdByUserId: userId, schemaVersion: 1, kind, divisionId: 'fish-farm', payload: { recordId: id, record } }, projections: [{ collection: 'fish_batches', id, divisionId: 'fish-farm', serverRevision: 0, updatedAt: Date.now(), data: batch }] });
        }
        window.dispatchEvent(new CustomEvent('bw-outbox-pending'));
        setMessage('Saved on this device. It will sync when this account is online.');
      } else {
        const response = await fetch('/api/farm/batches', { method: 'POST', headers: { 'Content-Type': 'application/json' }, credentials: 'same-origin', body: JSON.stringify({ kind, record }) });
        const result = await response.json();
        if (!response.ok) throw new Error(result.error || 'Could not save the farm record.');
        if (kind === 'farm.production') {
          const production = record as { batchId: string; batchCode: string; species: string; tankLabel: string; quantity: string };
          setBatches(rows => [{ id: production.batchId, batchCode: production.batchCode, species: production.species, tankLabel: production.tankLabel, producedQuantity: production.quantity, remainingQuantity: production.quantity, costingStatus: 'pending-accounting-policy', status: 'active', occurredAt: now }, ...rows]);
        } else {
          const mortality = record as { batchId: string; quantity: string };
          setBatches(rows => rows.map(row => row.id === mortality.batchId ? { ...row, remainingQuantity: String(Number(row.remainingQuantity) - Number(mortality.quantity)) } : row));
        }
        setEvents(rows => [{ id, type: kind === 'farm.production' ? 'production' : 'mortality', batchId: kind === 'farm.production' ? id : (record as { batchId: string }).batchId, quantity: String((record as { quantity: string }).quantity), reason: (record as { reason?: string }).reason, notes: String((record as { notes: string }).notes), occurredAt: now }, ...rows]);
        setMessage('Farm record saved.');
      }
      (document.querySelector('#farm-entry') as HTMLFormElement | null)?.reset();
    } catch (error) { setMessage(error instanceof Error ? error.message : 'Could not save the farm record.'); }
    finally { setBusy(false); }
  }

  return <>
    <div className="module-intro"><div className="module-icon">🐠</div><div><p className="eyebrow">FISH FARM · BATCH REGISTER</p><h2>Production and mortality</h2><p>Record batch quantities and immutable events. Fish valuation is held pending an approved biological asset policy.</p></div></div>
    <form id="farm-entry" className="record-form" action={save}>
      <label>Activity<select value={kind} onChange={event => setKind(event.target.value as typeof kind)}><option value="farm.production">Register production batch</option><option value="farm.mortality">Record mortality</option></select></label>
      {kind === 'farm.production' ? <><label>Batch code<input name="batchCode" required minLength={2} maxLength={40}/></label><label>Species<input name="species" required minLength={2} maxLength={100}/></label><label>Tank or pond<input name="tankLabel" maxLength={80}/></label></> : <><label>Batch<select name="batchId" required defaultValue=""><option value="" disabled>Choose a batch</option>{batches.filter(row => row.status === 'active' && Number(row.remainingQuantity) > 0).map(row => <option value={row.id} key={row.id}>{row.batchCode} · {row.species} · {row.remainingQuantity} available</option>)}</select></label><label>Mortality reason<input name="reason" required minLength={2} maxLength={200}/></label></>}
      <label>Fish count<input name="quantity" required inputMode="numeric" pattern="[0-9]+"/></label><label>Notes<textarea name="notes" maxLength={500}/></label>
      <button className="primary-button" disabled={busy}>{busy ? 'Saving…' : 'Save farm record'}</button>{message && <p role="status" className="form-message">{message}</p>}
    </form>
    <section className="table-wrap"><h2>Fish batches</h2><table><thead><tr><th>Batch</th><th>Species</th><th>Tank/pond</th><th>Produced</th><th>Remaining</th><th>Costing</th><th>Status</th></tr></thead><tbody>{batches.map(row => <tr key={row.id}><td>{row.batchCode}</td><td>{row.species}</td><td>{row.tankLabel || '—'}</td><td>{row.producedQuantity}</td><td>{row.remainingQuantity}</td><td>Pending policy</td><td>{row.status}</td></tr>)}</tbody></table>{!batches.length && <p className="table-empty">No fish batches recorded yet.</p>}</section>
    <section className="table-wrap"><h2>Recent farm events</h2><table><thead><tr><th>When</th><th>Event</th><th>Batch</th><th>Count</th><th>Reason</th></tr></thead><tbody>{events.map(row => <tr key={row.id}><td>{new Date(row.occurredAt).toLocaleString()}</td><td>{row.type}</td><td>{batches.find(batch => batch.id === row.batchId)?.batchCode || row.batchId.slice(0, 8)}</td><td>{row.quantity}</td><td>{row.reason || '—'}</td></tr>)}</tbody></table>{!events.length && <p className="table-empty">No farm events recorded yet.</p>}</section>
  </>;
}
