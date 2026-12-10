'use client';

import { useRef, useState, type FormEvent } from 'react';
import { useRouter } from 'next/navigation';
import { unresolvedCashSessionOperations } from '@/lib/offline/outbox';
import { cashSessionDeviceHeaders, syncPendingOperations } from '@/lib/offline/sync-client';

export type Register = { id: string; name: string; divisionId: string; locationId: string };
type CashSession = { id: string; divisionId: string; registerName: string; cashierUserId: string; cashierName: string; deviceId?: string; status: string; openingCash: string; cashSales: string; cashReceipts: string; cashPayments: string; cashRefunds: string; cashPurchaseRefunds?: string; cashIn: string; cashOut: string; cashExpenses: string; expectedCash?: string; countedCash?: string; variance?: string; closingNote?: string; openedAt: Date | string; closedAt?: Date | string };
type CashSessionDevice = { id: string; userId: string; label: string; lastSeenAt: Date | string };
type CashSessionDeviceEvent = { id: string; sessionId: string; cashierUserId: string; previousDeviceId?: string; previousDeviceLabel?: string; newDeviceId: string; newDeviceLabel: string; actorName: string; reason: string; occurredAt: Date | string };

function amount(value?: string) { const parsed = Number(value || 0); return Number.isFinite(parsed) ? parsed.toFixed(2) : '0.00'; }
function cents(value?: string) { const parsed = Number(value || 0); return Number.isFinite(parsed) ? Math.round(parsed * 100) : 0; }
function fromCents(value: number) { return (value / 100).toFixed(2); }
function date(value: Date | string) { const parsed = new Date(value); return Number.isNaN(parsed.getTime()) ? '—' : parsed.toLocaleString('en-LK', { timeZone: 'Asia/Colombo' }); }
function expectedSession(session: CashSession) { return session.expectedCash || fromCents(cents(session.openingCash) + cents(session.cashSales) + cents(session.cashReceipts) + cents(session.cashPurchaseRefunds) + cents(session.cashIn) - cents(session.cashPayments) - cents(session.cashRefunds) - cents(session.cashOut) - cents(session.cashExpenses)); }

export function CashRegisterWorkspace({ registers, activeSession, sessions, canReview, canMoveDrawer, canManageDevices, eligibleDevices, assignmentEvents, userId, role }: { registers: Register[]; activeSession: CashSession | null; sessions: CashSession[]; canReview: boolean; canMoveDrawer: boolean; canManageDevices: boolean; eligibleDevices: CashSessionDevice[]; assignmentEvents: CashSessionDeviceEvent[]; userId: string; role: string }) {
  const router = useRouter();
  const [registerId, setRegisterId] = useState(registers.find(register => register.divisionId === 'aquarium-shop')?.id || registers[0]?.id || '');
  const [openingCash, setOpeningCash] = useState('0.00');
  const [entryKind, setEntryKind] = useState<'cash_in'|'cash_out'|'expense'>('cash_out');
  const [entryAmount, setEntryAmount] = useState('');
  const [entryNote, setEntryNote] = useState('');
  const [countedCash, setCountedCash] = useState('');
  const [closingNote, setClosingNote] = useState('');
  const [busy, setBusy] = useState(false), [error, setError] = useState(''), [notice, setNotice] = useState('');
  const closeAttempt = useRef<{ sessionId: string; eventId: string } | null>(null);

  async function submit(body: Record<string, unknown>, success: string) {
    setBusy(true); setError(''); setNotice('');
    try {
      if (body.action === 'close') {
        if (!navigator.onLine) throw new Error('Connect to the internet before closing a cash session.');
        await syncPendingOperations(userId, role);
        const pending = await unresolvedCashSessionOperations(userId, String(body.sessionId));
        if (pending.length) throw new Error(`${pending.length} cash transaction${pending.length === 1 ? '' : 's'} on this browser still need synchronization or conflict review. Resolve them before closing this drawer.`);
      }
      const response = await fetch('/api/cash-sessions', { method: 'POST', headers: { 'Content-Type': 'application/json', ...cashSessionDeviceHeaders(userId) }, credentials: 'same-origin', body: JSON.stringify(body) });
      const result = await response.json() as { error?: string };
      if (!response.ok) throw new Error(result.error || 'Cash session update failed.');
      setNotice(success); router.refresh();
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'Cash session update failed.'); }
    finally { setBusy(false); }
  }

  function openSession(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); if (!registerId) return;
    void submit({ action: 'open', sessionId: crypto.randomUUID(), registerId, openingCash }, 'Cash register session opened.');
  }
  function addEntry(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); if (!activeSession) return;
    void submit({ action: 'entry', eventId: crypto.randomUUID(), sessionId: activeSession.id, kind: entryKind, amount: entryAmount, note: entryNote }, 'Cash movement recorded.');
  }
  function closeSession(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); if (!activeSession) return;
    if (closeAttempt.current?.sessionId !== activeSession.id) closeAttempt.current = { sessionId: activeSession.id, eventId: crypto.randomUUID() };
    void submit({ action: 'close', closeEventId: closeAttempt.current.eventId, sessionId: activeSession.id, countedCash, note: closingNote }, 'Session count submitted. Any difference is held for manager review.');
  }

  function reassignDevice(event: FormEvent<HTMLFormElement>, sessionId: string) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    void submit({ action: 'reassign', eventId: crypto.randomUUID(), sessionId, deviceId: String(form.get('deviceId') || ''), reason: String(form.get('reason') || '') }, 'Cash session browser reassigned and recorded in the audit history.');
  }

  function deviceDescription(deviceId?: string, label?: string) {
    return deviceId ? `${label || 'Registered browser'} · ${deviceId.slice(0, 8)}` : 'Unassigned legacy session';
  }

  const expected = activeSession ? fromCents(cents(activeSession.openingCash) + cents(activeSession.cashSales) + cents(activeSession.cashReceipts) + cents(activeSession.cashPurchaseRefunds) + cents(activeSession.cashIn) - cents(activeSession.cashPayments) - cents(activeSession.cashRefunds) - cents(activeSession.cashOut) - cents(activeSession.cashExpenses)) : '0.00';
  return <>
    {error && <p className="form-error" role="alert">{error}</p>}{notice && <p className="user-notice" role="status">{notice}</p>}
    {activeSession ? <section className="form-panel cash-session-panel">
      <div className="form-panel-head"><div><h3>{activeSession.registerName}</h3><p>Opened {date(activeSession.openedAt)} · cash in this session is isolated to your cashier account.</p></div><span className="user-status-active">Open</span></div>
      <div className="cash-session-summary"><div><span>Division · {activeSession.divisionId.replaceAll('-', ' ')}</span><b>{activeSession.registerName}</b></div><div><span>Opening float</span><b>LKR {amount(activeSession.openingCash)}</b></div><div><span>Cash sales</span><b>LKR {amount(activeSession.cashSales)}</b></div><div><span>Customer receipts</span><b>LKR {amount(activeSession.cashReceipts)}</b></div><div><span>Supplier cash payments</span><b>LKR {amount(activeSession.cashPayments)}</b></div><div><span>Supplier return refunds</span><b>LKR {amount(activeSession.cashPurchaseRefunds)}</b></div><div><span>Cash refunds</span><b>LKR {amount(activeSession.cashRefunds)}</b></div><div><span>Cash in from bank</span><b>LKR {amount(activeSession.cashIn)}</b></div><div><span>Cash out to bank</span><b>LKR {amount(activeSession.cashOut)}</b></div><div><span>Cash expenses</span><b>LKR {amount(activeSession.cashExpenses)}</b></div><div><span>Expected drawer</span><b>LKR {expected}</b></div></div>
      {canMoveDrawer && <form className="cash-session-form" onSubmit={addEntry}><h4>Record drawer movement</h4><label>Movement<select value={entryKind} onChange={event => setEntryKind(event.target.value as typeof entryKind)}><option value="cash_in">Cash in from bank</option><option value="cash_out">Cash out to bank</option><option value="expense">Expense from drawer</option></select></label><label>Amount<input type="number" min="0.01" step="0.01" value={entryAmount} onChange={event => setEntryAmount(event.target.value)} required /></label><label>Reason<input value={entryNote} onChange={event => setEntryNote(event.target.value)} minLength={2} maxLength={300} required /></label><button className="outline-button" disabled={busy}>Save and post movement</button><small>Bank transfers and expenses update the accounting ledger with the drawer.</small></form>}
      <form className="cash-session-form cash-close-form" onSubmit={closeSession}><h4>Close and count drawer</h4><label>Actual cash counted<input type="number" min="0" step="0.01" value={countedCash} onChange={event => setCountedCash(event.target.value)} required /></label><label>Closing note<input value={closingNote} onChange={event => setClosingNote(event.target.value)} maxLength={300} /></label><button className="form-submit" disabled={busy}>Submit close count</button><small>Before closing, this browser syncs cash transactions queued on this device. A non-zero difference pauses final closure until manager approval.</small></form>
    </section> : <section className="form-panel cash-session-panel"><div className="form-panel-head"><div><h3>Open a cashier session</h3><p>Choose a counter and count the opening float. Only one active cashier can use a counter at a time.</p></div></div><form className="cash-session-form" onSubmit={openSession}><label>Counter<select value={registerId} onChange={event => setRegisterId(event.target.value)} required>{registers.map(register => <option key={register.id} value={register.id}>{register.name}</option>)}</select></label><label>Opening cash float<input type="number" min="0" step="0.01" value={openingCash} onChange={event => setOpeningCash(event.target.value)} required /></label><button className="form-submit" disabled={busy || registers.length === 0}>{busy ? 'Opening…' : 'Open cash session'}</button></form>{registers.length === 0 && <p className="table-empty">No active cash counters are configured for your role.</p>}</section>}
    <section className="form-panel cash-session-panel">
      <div className="form-panel-head"><div><h3>Cash session history</h3><p>Cashiers see their own sessions. Managers can review all divisions and approve drawer differences. Only owners can reassign a lost session browser.</p></div></div>
      <div className="table-wrap"><table><thead><tr><th>Division / counter</th><th>Cashier</th>{canManageDevices && <th>Assigned browser</th>}<th>Opened</th><th>Closed</th><th>Expected</th><th>Counted</th><th>Difference</th><th>Status</th>{canReview && <th>Review</th>}{canManageDevices && <th>Browser recovery</th>}</tr></thead>
        <tbody>{sessions.map(session => <tr key={session.id}>
          <td><b>{session.divisionId.replaceAll('-', ' ')}</b><small>{session.registerName}</small></td><td>{session.cashierName}</td>{canManageDevices && <td title={session.deviceId}>{deviceDescription(session.deviceId, eligibleDevices.find(device => device.id === session.deviceId)?.label)}</td>}<td>{date(session.openedAt)}</td><td>{session.closedAt ? date(session.closedAt) : 'Open'}</td>
          <td>LKR {amount(expectedSession(session))}</td><td>{session.countedCash ? 'LKR ' + amount(session.countedCash) : '—'}</td><td>{session.variance ? 'LKR ' + amount(session.variance) : '—'}</td><td>{session.status.replaceAll('_', ' ')}</td>
          {canReview && <td>{session.status === 'review_required' && <button className="outline-button" disabled={busy} onClick={() => void submit({ action: 'approve', sessionId: session.id }, 'Cash difference approved and session closed.')}>Approve difference</button>}</td>}
          {canManageDevices && <td>{session.status === 'open' ? (() => {
            const choices = eligibleDevices.filter(device => device.userId === session.cashierUserId && device.id !== session.deviceId);
            return choices.length ? <form key={`${session.id}:${session.deviceId || 'unbound'}`} className="cash-session-form" onSubmit={event => reassignDevice(event, session.id)}><label>Registered browser<select name="deviceId" defaultValue="" required><option value="" disabled>Select browser</option>{choices.map(device => <option key={device.id} value={device.id}>{device.label} · last seen {date(device.lastSeenAt)}</option>)}</select></label><label>Reason<input name="reason" minLength={5} maxLength={300} placeholder="e.g. cashier browser was replaced" required /></label><button className="outline-button" disabled={busy}>Reassign browser</button></form> : <small>Register the replacement browser for this cashier before reassignment.</small>;
          })() : '—'}</td>}
        </tr>)}</tbody>
      </table>{sessions.length === 0 && <p className="table-empty">No cash sessions yet.</p>}</div>
    </section>
    {canManageDevices && <section className="form-panel cash-session-panel"><div className="form-panel-head"><div><h3>Browser reassignment audit</h3><p>Each owner reassignment records the cashier, prior and new browser IDs, reason, timestamp, and owner name. Browser IDs can be spoofed and do not prove hardware identity.</p></div></div><div className="table-wrap"><table><thead><tr><th>Time</th><th>Cashier</th><th>Previous browser</th><th>Assigned browser</th><th>Owner</th><th>Reason</th></tr></thead><tbody>{assignmentEvents.map(item => <tr key={item.id}><td>{date(item.occurredAt)}</td><td>{sessions.find(session => session.id === item.sessionId)?.cashierName || item.cashierUserId}</td><td>{deviceDescription(item.previousDeviceId, item.previousDeviceLabel)}</td><td>{deviceDescription(item.newDeviceId, item.newDeviceLabel)}</td><td>{item.actorName}</td><td>{item.reason}</td></tr>)}</tbody></table>{assignmentEvents.length === 0 && <p className="table-empty">No browser reassignments recorded.</p>}</div></section>}
  </>;
}
