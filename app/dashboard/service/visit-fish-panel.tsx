'use client';

import { useRef, useState, type FormEvent } from 'react';
import { Fish, Plus, Trash2 } from 'lucide-react';
import { validateVisitSpecies, visitFishUpdate, type VisitFishView } from '@/modules/service/visit-fish';
import styles from './visit-fish-panel.module.css';

type EditRow = { id: number; species: string; quantity: string };
const dateText = new Intl.DateTimeFormat('en-LK', { timeZone: 'Asia/Colombo', dateStyle: 'medium' });

export function VisitFishPanel({ jobId, linkedSite, online, inProgress }: { jobId: string; linkedSite: boolean; online: boolean; inProgress: boolean }) {
  const [view, setView] = useState<VisitFishView>();
  const [rows, setRows] = useState<EditRow[]>([]);
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const nextId = useRef(0);
  const pending = useRef(false);
  const canEdit = online && inProgress && !!view?.canEdit;
  const url = `/api/service/jobs/${encodeURIComponent(jobId)}/fish`;

  function setSaved(data: VisitFishView) {
    setView(data);
    setRows(data.entries.map(entry => ({ id: ++nextId.current, species: entry.species, quantity: String(entry.quantity) })));
  }

  async function load() {
    if (!online || !linkedSite || pending.current) return;
    pending.current = true; setBusy(true); setMessage('');
    try {
      const response = await fetch(url, { cache: 'no-store' });
      const data = await response.json() as VisitFishView & { error?: string };
      if (!response.ok) { setMessage(data.error || 'The fish history could not be opened.'); return; }
      setSaved(data);
    } catch {
      setMessage('The fish history could not be opened. Check your connection and try again.');
    } finally { pending.current = false; setBusy(false); }
  }

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!view || !canEdit || pending.current) return;
    const payload = visitFishUpdate.safeParse({ expectedRevision: view.revision, entries: rows.map(row => ({ species: row.species, quantity: Number(row.quantity) })) });
    if (!payload.success) { setMessage('Enter a species name and a positive whole-number quantity on each line.'); return; }
    const invalid = validateVisitSpecies(payload.data.entries, view.previous?.entries || [], []);
    if (invalid) { setMessage(invalid); return; }
    pending.current = true; setBusy(true); setMessage('');
    try {
      const response = await fetch(url, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload.data) });
      const data = await response.json() as VisitFishView & { error?: string };
      if (!response.ok) { setMessage(data.error || 'The fish list was not saved.'); return; }
      setSaved(data); setMessage('Fish list saved for this visit.');
    } catch { setMessage('The fish list could not be confirmed. Reconnect and reload fish tracking before retrying.'); }
    finally { pending.current = false; setBusy(false); }
  }

  return <details className={styles.panel} onToggle={event => { if (event.currentTarget.open && !view) void load(); }}>
    <summary><Fish size={17} aria-hidden="true"/> Fish species by visit</summary>
    {!linkedSite ? <p>Fish tracking requires a saved customer site. Select one when scheduling the visit; typed addresses are not matched automatically.</p> : <>
      {!online && <p>Reconnect to check the latest site history and save changes. Fish lists are not queued offline.</p>}
      {!view && online && <button type="button" className="outline-button" disabled={busy} onClick={() => void load()}>{busy ? 'Loading fish history…' : 'Load fish history'}</button>}
      {view && <div className={styles.columns}>
        <section>
          <h4>Last visit with fish at this site</h4>
          {view.previous ? <>
            <p>{dateText.format(new Date(view.previous.visitedAt))} · {view.previous.jobNumber}</p>
            {view.previous.entries.length ? <ul>{view.previous.entries.map(entry => <li key={entry.species}><span>{entry.species}</span><strong>{entry.quantity}</strong></li>)}</ul> : <p>No fish were recorded on that visit.</p>}
          </> : <p>No prior fish records were found at this site.</p>}
        </section>
        <section>
          <h4>Fish for this visit</h4>
          {canEdit ? <form onSubmit={event => void save(event)}>
            <p>Choose different species from the last visit with fish. This log does not move stock.</p>
            {rows.map((row, index) => <div className={styles.row} key={row.id}>
              <label>Species {index + 1}<input required maxLength={80} value={row.species} disabled={busy} onChange={event => setRows(current => current.map(item => item.id === row.id ? { ...item, species: event.target.value } : item))}/></label>
              <label>Qty<input type="number" min={1} max={100000} step={1} inputMode="numeric" required value={row.quantity} disabled={busy} onChange={event => setRows(current => current.map(item => item.id === row.id ? { ...item, quantity: event.target.value } : item))}/></label>
              <button type="button" className="outline-button" disabled={busy} aria-label={`Remove fish row ${index + 1}`} onClick={() => setRows(current => current.filter(item => item.id !== row.id))}><Trash2 size={15} aria-hidden="true"/></button>
            </div>)}
            <div className={styles.actions}>
              <button type="button" className="outline-button" disabled={busy || rows.length >= 50} onClick={() => setRows(current => [...current, { id: ++nextId.current, species: '', quantity: '1' }])}><Plus size={15} aria-hidden="true"/> Add species</button>
              <button type="submit" className="primary-button" disabled={busy}>{busy ? 'Saving…' : 'Save fish list'}</button>
              <button type="button" className="outline-button" disabled={busy} onClick={() => void load()}>Reload saved list</button>
            </div>
          </form> : <>
            {view.entries.length ? <ul>{view.entries.map(entry => <li key={entry.species}><span>{entry.species}</span><strong>{entry.quantity}</strong></li>)}</ul> : <p>No fish are recorded for this visit.</p>}
            {online && inProgress && !view.canEdit ? <button type="button" className="outline-button" disabled={busy} onClick={() => void load()}>Reload fish tracking</button>
              : online && !inProgress && <p>Fish lists are editable only while the visit is In progress.</p>}
          </>}
        </section>
      </div>}
      {message && <p role="status">{message}</p>}
    </>}
  </details>;
}
