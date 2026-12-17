'use client';

import { useRef, useState, type FormEvent } from 'react';
import { Fish, Plus, Trash2 } from 'lucide-react';
import { speciesKey, visitFishMovement, type VisitFishMovement, type VisitFishStockView } from '@/modules/service/visit-fish';
import styles from './visit-fish-panel.module.css';

type Purpose = 'rotation' | 'replacement' | 'customer_request';
type RemovalKind = 'mortality' | 'replacement' | 'other';
type DraftLine = { id: number; source: string; quantity: string; reason: string; purpose: Purpose; removalKind: RemovalKind };
const purposeLabels: Record<Purpose, string> = { rotation: 'Routine rotation', replacement: 'Replace fish', customer_request: 'Customer requested more' };
const removalLabels: Record<RemovalKind, string> = { mortality: 'Fish died at site', replacement: 'Removed for replacement', other: 'Other removal' };
const dateText = new Intl.DateTimeFormat('en-LK', { timeZone: 'Asia/Colombo', dateStyle: 'medium' });
const maxLines = 25;

function asCount(value: string) {
  return /^\d+$/.test(value) && Number.isSafeInteger(Number(value)) && Number(value) > 0 && Number(value) <= 100000 ? Number(value) : 0;
}

export function VisitFishPanel({ jobId, linkedSite, online, inProgress, terminal, onVisitStarted }: { jobId: string; linkedSite: boolean; online: boolean; inProgress: boolean; terminal: boolean; onVisitStarted: (revision: number) => void }) {
  const [view, setView] = useState<VisitFishStockView>();
  const [placed, setPlaced] = useState<DraftLine[]>([]);
  const [removed, setRemoved] = useState<DraftLine[]>([]);
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const [unconfirmed, setUnconfirmed] = useState<VisitFishMovement>();
  const nextId = useRef(0);
  const pending = useRef(false);
  const canEdit = online && !terminal && Boolean(view?.canEdit || view?.canStartVisit);
  const startingVisit = !inProgress && Boolean(view?.canStartVisit);
  const locked = busy || !!unconfirmed;
  const url = `/api/service/jobs/${encodeURIComponent(jobId)}/fish`;
  const repeated = new Set((view?.previous?.entries || []).map(item => speciesKey(item.species)));
  const hasFarmStock = !!view?.farmBatches.length;

  async function load() {
    if (!online || !linkedSite || pending.current || unconfirmed) return;
    pending.current = true; setBusy(true); setMessage('');
    try {
      const response = await fetch(url, { cache: 'no-store' });
      const data = await response.json() as VisitFishStockView & { error?: string };
      if (!response.ok) { setMessage(data.error || 'Fish tracking could not be opened.'); return; }
      setView(data);
      if (data.farmBatches.length && (data.canEdit || data.canStartVisit)) setPlaced(rows => rows.length ? rows : [{ id: ++nextId.current, source: '', quantity: '1', purpose: 'rotation', reason: '', removalKind: 'other' }]);
    } catch {
      setMessage('Fish tracking could not be opened. Check your connection and try again.');
    } finally { pending.current = false; setBusy(false); }
  }

  function add(kind: 'placed' | 'removed') {
    const set = kind === 'placed' ? setPlaced : setRemoved;
    set(rows => [...rows, { id: ++nextId.current, source: '', quantity: '1', reason: '', purpose: 'rotation', removalKind: 'other' }]);
  }

  function edit(kind: 'placed' | 'removed', id: number, changes: Partial<Omit<DraftLine, 'id'>>) {
    const set = kind === 'placed' ? setPlaced : setRemoved;
    set(rows => rows.map(row => row.id === id ? { ...row, ...changes } : row));
  }

  async function post(payload: VisitFishMovement) {
    if (!online || pending.current) return;
    pending.current = true; setBusy(true); setMessage('');
    try {
      const response = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) });
      const data = await response.json().catch(() => ({})) as VisitFishStockView & { error?: string };
      if (!response.ok) {
        if (response.status >= 500) setUnconfirmed(payload);
        else setUnconfirmed(undefined);
        setMessage(data.error || 'The fish movement was not confirmed. Check stock before trying again.');
        return;
      }
      if (!Array.isArray(data.movements) || !Array.isArray(data.siteStock)) {
        setUnconfirmed(payload);
        setMessage('The result could not be confirmed. Retry the same movement to avoid posting it twice.');
        return;
      }
      setView(data);
      setPlaced(data.farmBatches.length ? [{ id: ++nextId.current, source: '', quantity: '1', purpose: 'rotation', reason: '', removalKind: 'other' }] : []);
      setRemoved([]); setUnconfirmed(undefined);
      if (payload.startVisit && data.jobInProgress && typeof data.jobRevision === 'number') onVisitStarted(data.jobRevision);
      window.dispatchEvent(new CustomEvent('bw-outbox-pending'));
      setMessage('Fish movement recorded. Farm and site counts are up to date.');
    } catch {
      setUnconfirmed(payload);
      setMessage('The result could not be confirmed. Reconnect and retry the same movement.');
    } finally { pending.current = false; setBusy(false); }
  }

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!view || !canEdit || locked || !placed.length && !removed.length) return;
    const placements = placed.filter(row => row.source).map(row => ({ batchId: row.source, quantity: asCount(row.quantity), ...(row.purpose !== 'rotation' ? { purpose: row.purpose, note: row.reason.trim() } : {}) }));
    const removals = removed.map(row => ({ holdingId: row.source, quantity: asCount(row.quantity), reason: row.reason.trim(), ...(row.removalKind !== 'other' ? { kind: row.removalKind } : {}) }));
    if (placements.some(item => {
      const batch = view.farmBatches.find(option => option.id === item.batchId);
      return !batch || !item.quantity || item.quantity > batch.available || (!item.purpose && repeated.has(speciesKey(batch.species))) || (item.purpose && (!item.note || item.note.length < 2));
    }) || removals.some(item => {
      const holding = view.siteStock.find(option => option.id === item.holdingId);
      return !holding || !item.quantity || item.quantity > holding.quantity || item.reason.length < 2;
    })) {
      setMessage('Choose an eligible source and enter a whole-number quantity within the available stock. A note is required for removals, replacements and customer top-ups.');
      return;
    }
    if (new Set(placements.map(item => item.batchId)).size !== placements.length || new Set(removals.map(item => item.holdingId)).size !== removals.length) {
      setMessage('Use one line per farm batch or site stock lot. Combine the quantities on that line.');
      return;
    }
    const validated = visitFishMovement.safeParse({ operationId: crypto.randomUUID(), expectedRevision: view.revision, ...(startingVisit ? { startVisit: true } : {}), placements, removals });
    if (!validated.success) { setMessage('Check the selected stock lines, quantities, and removal reasons.'); return; }
    await post(validated.data);
  }

  return <details className={styles.panel} onToggle={event => { if (event.currentTarget.open && !view) void load(); }}>
    <summary><Fish size={17} aria-hidden="true"/> {terminal ? 'Fish history' : 'Add fish'}</summary>
    {!linkedSite ? <p>Use a saved customer site when scheduling the visit. Typed addresses are not matched automatically.</p> : <>
      {!online && <p>Reconnect to check Farm and site quantities before posting. Fish movements are not queued offline.</p>}
      {!view && online && <button type="button" className="outline-button" disabled={busy} onClick={() => void load()}>{busy ? 'Loading fish stock…' : 'Load fish stock'}</button>}
      {view && <>
        <details className={styles.history}><summary>Site fish and previous visits</summary><div className={styles.columns}>
          <section>
            <h4>Last visit with fish at this site</h4>
            {view.previous ? <>
              <p>{dateText.format(new Date(view.previous.visitedAt))} · {view.previous.jobNumber}</p>
              <ul>{view.previous.entries.map(entry => <li key={entry.species}><span>{entry.species}</span><strong>{entry.quantity}</strong></li>)}</ul>
            </> : <p>No prior fish records were found here.</p>}
          </section>
          <section>
            <h4>Tracked fish at this site</h4>
            {view.siteStock.length ? <ul>{view.siteStock.map(lot => <li key={lot.id}><span>{lot.species}<small>Batch {lot.sourceBatchCode}</small></span><strong>{lot.quantity}</strong></li>)}</ul>
              : <p>No fish from Farm have been posted to this site yet. Older notes are not counted as stock.</p>}
          </section>
        </div></details>
        {canEdit && <form className={styles.editor} onSubmit={event => void save(event)}>
          <fieldset>
            <legend>Add fish from Farm</legend>
            {startingVisit && <p>Recording the first batch also starts the visit.</p>}
            {!hasFarmStock && <p>No Farm batches with available stock were found.</p>}
            {placed.map((row, index) => <div className={styles.row} key={row.id}>
              <label>Farm batch {index + 1}<select required={placed.length > 1 || !removed.length} value={row.source} disabled={locked} onChange={e => edit('placed', row.id, { source: e.target.value })}><option value="">Select Farm batch</option>{view.farmBatches.map(batch => {
                const blocked = row.purpose === 'rotation' && repeated.has(speciesKey(batch.species));
                return <option key={batch.id} value={batch.id} disabled={blocked}>{batch.species} · {batch.batchCode} · {batch.tankName} · {blocked ? 'used on last visit' : `${batch.available} available`}</option>;
              })}</select></label>
              <label>Qty<input type="number" min={1} max={100000} step={1} inputMode="numeric" required value={row.quantity} disabled={locked} onChange={e => edit('placed', row.id, { quantity: e.target.value })}/></label>
              <button type="button" className="outline-button" disabled={locked} aria-label={`Remove Farm row ${index + 1}`} onClick={() => setPlaced(rows => rows.filter(item => item.id !== row.id))}><Trash2 size={15} aria-hidden="true"/></button>
              <details className={styles.reason}><summary>Replacement or special request</summary><label>Placement purpose<select disabled={locked} value={row.purpose} onChange={e => edit('placed', row.id, { purpose: e.target.value as Purpose })}>{Object.entries(purposeLabels).map(([key, label]) => <option key={key} value={key}>{label}</option>)}</select></label>
              {row.purpose !== 'rotation' && <label className={styles.reason}>Placement note<input required minLength={2} maxLength={200} value={row.reason} disabled={locked} onChange={e => edit('placed', row.id, { reason: e.target.value })} placeholder="Why are these fish being added?"/></label>}</details>
            </div>)}
            <button type="button" className="outline-button" disabled={locked || !hasFarmStock || placed.length >= maxLines} onClick={() => add('placed')}><Plus size={15} aria-hidden="true"/> Add another batch</button>
          </fieldset>
          {!startingVisit && view.siteStock.length > 0 && <details className={styles.history}><summary>Remove fish already at site</summary><fieldset>
            <legend>Record a removal</legend>
            <p>This reduces the site count only. It does not return fish to Farm stock.</p>
            {removed.map((row, index) => <div className={styles.row} key={row.id}>
              <label>Site stock {index + 1}<select required value={row.source} disabled={locked} onChange={e => edit('removed', row.id, { source: e.target.value })}><option value="">Select tracked site stock</option>{view.siteStock.map(lot => <option key={lot.id} value={lot.id}>{lot.species} · {lot.sourceBatchCode} · {lot.quantity} at site</option>)}</select></label>
              <label>Qty<input type="number" min={1} max={100000} step={1} inputMode="numeric" required value={row.quantity} disabled={locked} onChange={e => edit('removed', row.id, { quantity: e.target.value })}/></label>
              <button type="button" className="outline-button" disabled={locked} aria-label={`Remove site row ${index + 1}`} onClick={() => setRemoved(rows => rows.filter(item => item.id !== row.id))}><Trash2 size={15} aria-hidden="true"/></button>
              <label className={styles.reason}>Removal type<select disabled={locked} value={row.removalKind} onChange={e => edit('removed', row.id, { removalKind: e.target.value as RemovalKind })}>{Object.entries(removalLabels).map(([key, label]) => <option key={key} value={key}>{label}</option>)}</select></label>
              <label className={styles.reason}>Reason<input required minLength={2} maxLength={200} value={row.reason} disabled={locked} onChange={e => edit('removed', row.id, { reason: e.target.value })} placeholder="For example: replaced during maintenance"/></label>
            </div>)}
            <button type="button" className="outline-button" disabled={locked || !view.siteStock.length || removed.length >= maxLines} onClick={() => add('removed')}><Plus size={15} aria-hidden="true"/> Record site removal</button>
          </fieldset></details>}
          <div className={styles.actions}>
            <button type="submit" className="primary-button" disabled={locked || (!placed.some(row => row.source) && !removed.length)}>{busy ? 'Saving…' : 'Record fish'}</button>
            <button type="button" className="outline-button" disabled={locked} onClick={() => void load()}>Refresh stock</button>
          </div>
        </form>}
        {unconfirmed && <button type="button" className="outline-button" disabled={!online || busy} onClick={() => void post(unconfirmed)}>Retry same movement</button>}
        {online && !canEdit && !unconfirmed && !terminal && <p>This job or your role does not allow posting fish. <button type="button" className="outline-button" disabled={busy} onClick={() => void load()}>Refresh stock</button></p>}
        <details className={styles.history}><summary>Fish recorded on this visit</summary>
          {view.movements.length ? <ul>{view.movements.map(movement => <li key={movement.id}>
            <span><b>{movement.species}</b><small>{movement.action === 'placed' ? purposeLabels[movement.purpose || 'rotation'] : removalLabels[movement.kind || 'other']} · {movement.sourceBatchCode} · {dateText.format(new Date(movement.occurredAt))}</small>{(movement.note || movement.reason) && <small>{movement.note || movement.reason}</small>}</span>
            <strong>{movement.action === 'placed' ? '+' : '−'}{movement.quantity}</strong>
          </li>)}</ul> : <p>No stock movements posted on this visit.</p>}
          {view.entries.length > 0 && <p>Species recorded for rotation: {view.entries.map(entry => `${entry.species} × ${entry.quantity}`).join(', ')}.</p>}
        </details>
      </>}
      {message && <p role="status">{message}</p>}
    </>}
  </details>;
}
