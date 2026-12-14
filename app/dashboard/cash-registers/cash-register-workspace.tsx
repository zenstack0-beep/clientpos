'use client';

import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { useRouter } from 'next/navigation';
import { decimal, money } from '@/lib/financial/decimal';
import { unresolvedCashSessionOperations } from '@/lib/offline/outbox';
import { cashSessionDeviceHeaders, syncPendingOperations } from '@/lib/offline/sync-client';
import { CounterResume } from './counter-resume';
import { expectedSessionCash } from '@/modules/accounting/cash-session-report';

export type Register = { id: string; name: string; divisionId: string; locationId: string };
type CashSession = { id: string; divisionId: string; registerName: string; cashierUserId: string; cashierName: string; deviceId?: string; status: string; openingCash: string; cashSales: string; cashReceipts: string; cashPayments: string; cashRefunds: string; cashPurchaseRefunds?: string; cashIn: string; cashOut: string; cashExpenses: string; expectedCash?: string; countedCash?: string; variance?: string; closingNote?: string; openedAt: Date | string; closedAt?: Date | string };
type CounterRow = Register & { active: boolean; hasOpenSession: boolean };
type CashSessionDevice = { id: string; userId: string; label: string; lastSeenAt: Date | string };
type CashSessionDeviceEvent = { id: string; sessionId: string; cashierUserId: string; cashierName?: string; previousDeviceId?: string; previousDeviceLabel?: string; newDeviceId: string; newDeviceLabel: string; actorName: string; reason: string; occurredAt: Date | string };
type DailyCashReport = { date: string; divisionId: string; divisions: Array<{ id: string; name: string }>; sessions: CashSession[]; totals: { sessionCount: number; awaitingReviewCount: number; expectedCash: string; countedCash: string; variance: string } };

function amount(value?: string) { try { return money(value || '0').toFixed(2); } catch { return '0.00'; } }
function date(value: Date | string) { const parsed = new Date(value); return Number.isNaN(parsed.getTime()) ? '—' : parsed.toLocaleString('en-LK', { timeZone: 'Asia/Colombo' }); }
function expectedSession(session: CashSession) { return expectedSessionCash(session); }

export function CashRegisterWorkspace({ registers, activeSession, sessions, canReview, canMoveDrawer, canManageDevices, eligibleDevices, assignmentEvents, sessionPager, dailyPager, auditPager, dailyReport, showDivisionReportFilter, canManageCounters, counterRows, userId, role }: { registers: Register[]; activeSession: CashSession | null; sessions: CashSession[]; canReview: boolean; canMoveDrawer: boolean; canManageDevices: boolean; eligibleDevices: CashSessionDevice[]; assignmentEvents: CashSessionDeviceEvent[]; sessionPager?: ReactNode; dailyPager?: ReactNode; auditPager?: ReactNode; dailyReport: DailyCashReport; showDivisionReportFilter: boolean; canManageCounters: boolean; counterRows: CounterRow[]; userId: string; role: string }) {
  const router = useRouter();
  const [registerId, setRegisterId] = useState(registers.find(register => register.divisionId === 'aquarium-shop')?.id || registers[0]?.id || '');
  const [openingCash, setOpeningCash] = useState('0.00');
  const [newCounterName, setNewCounterName] = useState('');
  const [newCounterDivision, setNewCounterDivision] = useState(dailyReport.divisions.find(division => division.id === 'aquarium-shop')?.id || dailyReport.divisions[0]?.id || '');
  const [entryKind, setEntryKind] = useState<'cash_in'|'cash_out'|'expense'>('cash_out');
  const [entryAmount, setEntryAmount] = useState('');
  const [entryNote, setEntryNote] = useState('');
  const [countedCash, setCountedCash] = useState('');
  const [closingNote, setClosingNote] = useState('');
  const [busy, setBusy] = useState(false), [error, setError] = useState(''), [notice, setNotice] = useState('');
  const closeAttempt = useRef<{ sessionId: string; eventId: string } | null>(null);
  const messageRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (error || notice) messageRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
  }, [error, notice]);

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
      const result = await response.json() as { error?: string; code?: string; result?: { expectedCash: string; countedCash: string; variance: string } };
      if (!response.ok) {
        if (result.code === 'CASH_COUNT_EXPECTED_CHANGED') router.refresh();
        throw new Error(result.error || 'Cash session update failed.');
      }
      const close = body.action === 'close' ? result.result : undefined;
      setNotice(close ? `Expected LKR ${close.expectedCash} · Counted LKR ${close.countedCash} · Difference LKR ${close.variance}. ${success}` : success);
      router.refresh();
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'Cash session update failed.'); }
    finally { setBusy(false); }
  }

  async function manageCounters(body: Record<string, unknown>, success: string): Promise<boolean> {
    setBusy(true); setError(''); setNotice('');
    try {
      const response = await fetch('/api/cash-registers', { method: 'POST', headers: { 'Content-Type': 'application/json' }, credentials: 'same-origin', body: JSON.stringify(body) });
      const result = await response.json() as { error?: string };
      if (!response.ok) throw new Error(result.error || 'Cash counters could not be saved.');
      setNotice(success); router.refresh(); return true;
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'Cash counters could not be saved.'); return false; }
    finally { setBusy(false); }
  }
  function addCounter(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void manageCounters({ action: 'create', name: newCounterName, divisionId: newCounterDivision }, 'Cash counter added.').then(saved => { if (saved) setNewCounterName(''); });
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
    void submit({ action: 'close', closeEventId: closeAttempt.current.eventId, sessionId: activeSession.id, countedCash, note: closingNote, expectedCashAtCount: expectedSession(activeSession) }, 'Session count submitted. Any difference is held for manager review.');
  }

  function reassignDevice(event: FormEvent<HTMLFormElement>, sessionId: string) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    void submit({ action: 'reassign', eventId: crypto.randomUUID(), sessionId, deviceId: String(form.get('deviceId') || ''), reason: String(form.get('reason') || '') }, 'Cash session browser reassigned and recorded in the audit history.');
  }

  function deviceDescription(deviceId?: string, label?: string) {
    return deviceId ? `${label || 'Registered browser'} · ${deviceId.slice(0, 8)}` : 'Unassigned legacy session';
  }

  const expected = activeSession ? expectedSession(activeSession) : '0.00';
  const difference = /^\d{1,12}(?:\.\d{1,2})?$/.test(countedCash) ? money(decimal(countedCash).minus(expected)).toFixed(2) : undefined;
  return <>
    <div ref={messageRef} className="cash-session-messages">{error && <p className="form-error" role="alert">{error}</p>}{notice && <p className="user-notice" role="status">{notice}</p>}</div>
    {activeSession ? <section className="form-panel cash-session-panel">
      <div className="form-panel-head"><div><h3>{activeSession.registerName}</h3><p>Opened {date(activeSession.openedAt)} · cash in this session is isolated to your cashier account.</p></div><span className="user-status-active">Open</span></div>
      <CounterResume key={activeSession.id} sessionId={activeSession.id} registerName={activeSession.registerName} userId={userId}/>
      <div className="cash-session-summary"><div><span>Division · {activeSession.divisionId.replaceAll('-', ' ')}</span><b>{activeSession.registerName}</b></div><div><span>Opening float</span><b>LKR {amount(activeSession.openingCash)}</b></div><div><span>Cash sales</span><b>LKR {amount(activeSession.cashSales)}</b></div><div><span>Customer receipts</span><b>LKR {amount(activeSession.cashReceipts)}</b></div><div><span>Supplier cash payments</span><b>LKR {amount(activeSession.cashPayments)}</b></div><div><span>Supplier return refunds</span><b>LKR {amount(activeSession.cashPurchaseRefunds)}</b></div><div><span>Cash refunds</span><b>LKR {amount(activeSession.cashRefunds)}</b></div><div><span>Cash in from bank</span><b>LKR {amount(activeSession.cashIn)}</b></div><div><span>Cash out to bank</span><b>LKR {amount(activeSession.cashOut)}</b></div><div><span>Cash expenses</span><b>LKR {amount(activeSession.cashExpenses)}</b></div><div><span>Expected drawer</span><b>LKR {expected}</b></div></div>
      {canMoveDrawer && <form className="cash-session-form" onSubmit={addEntry}><h4>Record drawer movement</h4><label>Movement<select value={entryKind} onChange={event => setEntryKind(event.target.value as typeof entryKind)}><option value="cash_in">Cash in from bank</option><option value="cash_out">Cash out to bank</option><option value="expense">Expense from drawer</option></select></label><label>Amount<input type="number" min="0.01" step="0.01" value={entryAmount} onChange={event => setEntryAmount(event.target.value)} required /></label><label>Reason<input value={entryNote} onChange={event => setEntryNote(event.target.value)} minLength={2} maxLength={300} required /></label><button className="outline-button" disabled={busy}>Save and post movement</button><small>Bank transfers and expenses update the accounting ledger with the drawer.</small></form>}
      <form className="cash-session-form cash-close-form" onSubmit={closeSession}>
        <h4>Close and count drawer</h4>
        <div className="cash-session-summary cash-close-summary" role="status" aria-label="Drawer closing amounts">
          <div><span>Expected cash in drawer</span><b>LKR {expected}</b></div>
          {difference !== undefined && <div><span>Difference (counted − expected)</span><b>LKR {difference}</b></div>}
        </div>
        <small>Opening float + cash sales and other cash in − refunds and other cash out. Card and bank sales are not drawer cash.</small>
        <button type="button" className="outline-button" disabled={busy} onClick={() => router.refresh()}>Refresh expected cash</button>
        <label>Actual cash counted<input type="number" min="0" step="0.01" value={countedCash} onChange={event => setCountedCash(event.target.value)} required /></label><label>Closing note<input value={closingNote} onChange={event => setClosingNote(event.target.value)} maxLength={300} /></label><button className="form-submit" disabled={busy}>Submit close count</button><small>Before closing, this browser syncs cash transactions queued on this device. A non-zero difference pauses final closure until manager approval.</small></form>
    </section> : <section className="form-panel cash-session-panel"><div className="form-panel-head"><div><h3>Open a cashier session</h3><p>Choose a counter and count the opening float. Only one active cashier can use a counter at a time.</p></div></div><form className="cash-session-form" onSubmit={openSession}><label>Counter<select value={registerId} onChange={event => setRegisterId(event.target.value)} required>{registers.map(register => <option key={register.id} value={register.id}>{register.name}</option>)}</select></label><label>Opening cash float<input type="number" min="0" step="0.01" value={openingCash} onChange={event => setOpeningCash(event.target.value)} required /></label><button className="form-submit" disabled={busy || registers.length === 0}>{busy ? 'Opening…' : 'Open cash session'}</button></form>{registers.length === 0 && <p className="table-empty">{canManageCounters ? 'No cash counters exist yet. Use "Manage cash counters" below to create the default counters or add your own.' : 'No active cash counters were found for your role. Ask the owner to add a counter under Cash registers > Manage cash counters.'}</p>}</section>}
    {canManageCounters && <section className="form-panel cash-session-panel">
      <div className="form-panel-head"><div><h3>Manage cash counters</h3><p>Only the owner can add counters or switch them off. A counter with an open cashier session cannot be switched off. Counters are linked to the division&apos;s main stock location.</p></div>{counterRows.length === 0 && <button type="button" className="outline-button" disabled={busy} onClick={() => void manageCounters({ action: 'seed_defaults' }, 'Default cash counters created.')}>Create default counters</button>}</div>
      <form className="cash-session-form" onSubmit={addCounter}><label>Counter name<input value={newCounterName} onChange={event => setNewCounterName(event.target.value)} minLength={2} maxLength={60} placeholder="e.g. Shop counter 4" required /></label><label>Division<select value={newCounterDivision} onChange={event => setNewCounterDivision(event.target.value)} required>{dailyReport.divisions.map(division => <option key={division.id} value={division.id}>{division.name}</option>)}</select></label><button className="form-submit" disabled={busy || !newCounterDivision}>Add counter</button></form>
      <div className="table-wrap" role="region" aria-label="Counters" tabIndex={0}><table><thead><tr><th>Counter</th><th>Division</th><th>Status</th><th>Action</th></tr></thead><tbody>{counterRows.map(counter => <tr key={counter.id}><td><b>{counter.name}</b><small>{counter.id}</small></td><td>{counter.divisionId.replaceAll('-', ' ')}</td><td>{counter.active ? (counter.hasOpenSession ? 'Active · session open' : 'Active') : 'Switched off'}</td><td><button type="button" className="outline-button" disabled={busy || (counter.active && counter.hasOpenSession)} onClick={() => void manageCounters({ action: 'set_active', registerId: counter.id, active: !counter.active }, counter.active ? 'Counter switched off.' : 'Counter switched on.')}>{counter.active ? 'Switch off' : 'Switch on'}</button></td></tr>)}</tbody></table>{counterRows.length === 0 && <p className="table-empty">No counters yet.</p>}</div>
    </section>}
    <section className="form-panel cash-session-panel" id="daily-cash-report">
      <div className="form-panel-head"><div><h3>Daily cash close report</h3><p>Sessions are grouped by their close date in Asia/Colombo. This report reconciles shifts; it does not attribute cash movements to individual transaction dates.</p></div></div>
      <form className="cash-session-form" method="get" action="/dashboard/cash-registers"><label>Business date<input type="date" name="date" defaultValue={dailyReport.date} required /></label>{showDivisionReportFilter && <label>Division<select name="division" defaultValue={dailyReport.divisionId}><option value="">All divisions</option>{dailyReport.divisions.map(division => <option key={division.id} value={division.id}>{division.name}</option>)}</select></label>}<button className="outline-button">View report</button></form>
      <div className="cash-session-summary"><div><span>Closed sessions</span><b>{dailyReport.totals.sessionCount}</b></div><div><span>Expected cash</span><b>LKR {amount(dailyReport.totals.expectedCash)}</b></div><div><span>Counted cash</span><b>LKR {amount(dailyReport.totals.countedCash)}</b></div><div><span>Combined difference</span><b>LKR {amount(dailyReport.totals.variance)}</b></div><div><span>Awaiting approval</span><b>{dailyReport.totals.awaitingReviewCount}</b></div></div>
      <div className="table-wrap" role="region" aria-label="Daily cash close report" tabIndex={0}><table><thead><tr><th>Division / counter</th><th>Cashier</th><th>Opened</th><th>Closed</th><th>Expected</th><th>Counted</th><th>Difference</th><th>Status</th></tr></thead><tbody>{dailyReport.sessions.map(session => <tr key={session.id}><td><b>{session.divisionId.replaceAll('-', ' ')}</b><small>{session.registerName}</small></td><td>{session.cashierName}</td><td>{date(session.openedAt)}</td><td>{session.closedAt ? date(session.closedAt) : '—'}</td><td>LKR {amount(expectedSession(session))}</td><td>{session.countedCash ? 'LKR ' + amount(session.countedCash) : '—'}</td><td>{session.variance ? 'LKR ' + amount(session.variance) : 'LKR 0.00'}</td><td>{session.status.replaceAll('_', ' ')}</td></tr>)}</tbody></table>{dailyReport.sessions.length === 0 && <p className="table-empty">No sessions were closed on this date.</p>}</div>{dailyPager}
    </section>
    <section className="form-panel cash-session-panel" id="cash-session-history">
      <div className="form-panel-head"><div><h3>Cash session history</h3><p>Cashiers see their own sessions. Managers can review all divisions and approve drawer differences. Only owners can reassign a lost session browser.</p></div></div>
      <div className="table-wrap" role="region" aria-label="Cash session history" tabIndex={0}><table><thead><tr><th>Division / counter</th><th>Cashier</th>{canManageDevices && <th>Assigned browser</th>}<th>Opened</th><th>Closed</th><th>Expected</th><th>Counted</th><th>Difference</th><th>Status</th>{canReview && <th>Review</th>}{canManageDevices && <th>Browser recovery</th>}</tr></thead>
        <tbody>{sessions.map(session => <tr key={session.id}>
          <td><b>{session.divisionId.replaceAll('-', ' ')}</b><small>{session.registerName}</small></td><td>{session.cashierName}</td>{canManageDevices && <td title={session.deviceId}>{deviceDescription(session.deviceId, eligibleDevices.find(device => device.id === session.deviceId)?.label)}</td>}<td>{date(session.openedAt)}</td><td>{session.closedAt ? date(session.closedAt) : 'Open'}</td>
          <td>LKR {amount(expectedSession(session))}</td><td>{session.countedCash ? 'LKR ' + amount(session.countedCash) : '—'}</td><td>{session.variance ? 'LKR ' + amount(session.variance) : '—'}</td><td>{session.status.replaceAll('_', ' ')}</td>
          {canReview && <td>{session.status === 'review_required' && <button className="outline-button" disabled={busy} onClick={() => void submit({ action: 'approve', sessionId: session.id }, 'Cash difference approved and session closed.')}>Approve difference</button>}</td>}
          {canManageDevices && <td>{session.status === 'open' ? (() => {
            const choices = eligibleDevices.filter(device => device.userId === session.cashierUserId && device.id !== session.deviceId);
            return choices.length ? <form key={`${session.id}:${session.deviceId || 'unbound'}`} className="cash-session-form" onSubmit={event => reassignDevice(event, session.id)}><label>Registered browser<select name="deviceId" defaultValue="" required><option value="" disabled>Select browser</option>{choices.map(device => <option key={device.id} value={device.id}>{device.label} · last seen {date(device.lastSeenAt)}</option>)}</select></label><label>Reason<input name="reason" minLength={5} maxLength={300} placeholder="e.g. cashier browser was replaced" required /></label><button className="outline-button" disabled={busy}>Reassign browser</button></form> : <small>Register the replacement browser for this cashier before reassignment.</small>;
          })() : '—'}</td>}
        </tr>)}</tbody>
      </table>{sessions.length === 0 && <p className="table-empty">No cash sessions yet.</p>}</div>{sessionPager}
    </section>
    {canManageDevices && <section className="form-panel cash-session-panel" id="browser-reassignments"><div className="form-panel-head"><div><h3>Browser reassignment audit</h3><p>Each owner reassignment records the cashier, prior and new browser IDs, reason, timestamp, and owner name. Browser IDs can be spoofed and do not prove hardware identity.</p></div></div><div className="table-wrap" role="region" aria-label="Browser reassignment audit" tabIndex={0}><table><thead><tr><th>Time</th><th>Cashier</th><th>Previous browser</th><th>Assigned browser</th><th>Owner</th><th>Reason</th></tr></thead><tbody>{assignmentEvents.map(item => <tr key={item.id}><td>{date(item.occurredAt)}</td><td>{sessions.find(session => session.id === item.sessionId)?.cashierName || item.cashierName || item.cashierUserId}</td><td>{deviceDescription(item.previousDeviceId, item.previousDeviceLabel)}</td><td>{deviceDescription(item.newDeviceId, item.newDeviceLabel)}</td><td>{item.actorName}</td><td>{item.reason}</td></tr>)}</tbody></table>{assignmentEvents.length === 0 && <p className="table-empty">No browser reassignments recorded.</p>}</div>{auditPager}</section>}
  </>;
}