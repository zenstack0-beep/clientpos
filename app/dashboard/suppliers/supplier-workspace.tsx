'use client';

import recordTable from '../responsive-record-table.module.css';

import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { cashSessionDeviceHeaders } from '@/lib/offline/sync-client';
import { DashboardMetricCards, type DashboardMetric } from '../overview/dashboard-metric-cards';
import styles from './supplier-workspace.module.css';
import type { AccountStatementRow } from '@/modules/accounting/statements';

type Supplier = { id: string; name: string; companyName: string; phone: string; email: string; address: string; contact: string; whatsapp: string; terms: string; notes: string; balance: string; dues: Array<{ id: string; amount: string }> };
type CashSession = { id: string; divisionId: string; registerName: string };
type Modal = { kind: 'new' } | { kind: 'pay' | 'edit' | 'archive' | 'statement'; row: Supplier };
const names: Record<string,string> = { 'aquarium-shop': 'Aquarium Shop', 'fish-farm': 'Fish Farm', 'aquarium-service': 'Aquarium Service' };

export function SupplierWorkspace({ rows, metrics, q, canView, canPay, canReadMoney, userId, cashSession }: {
  rows: Supplier[]; metrics: DashboardMetric[]; q: string; canView: boolean; canPay: boolean; canReadMoney: boolean; userId: string; cashSession: CashSession | null
}) {
  const router = useRouter();
  const [modal, setModal] = useState<Modal | null>(null);
  const [notice, setNotice] = useState('');
  const [query, setQuery] = useState(q);
  useEffect(() => {
    if (query.trim() === q) return;
    const timer = window.setTimeout(() => router.replace('/dashboard/suppliers' + (query.trim() ? '?q=' + encodeURIComponent(query.trim()) : ''), { scroll: false }), 300);
    return () => window.clearTimeout(timer);
  }, [query, q, router]);
  return <div className={styles.workspace}>
    <header className={styles.header}><h1>Suppliers</h1><div className={styles.actions}>
      <a className="outline-button" href="/api/suppliers?export=csv" download>Export CSV</a>
      <button className="primary-link" type="button" onClick={() => setModal({ kind: 'new' })}>+ New supplier</button>
    </div></header>
    <DashboardMetricCards metrics={metrics} label="Supplier summary"/>
    {notice && <p role="status" className="sync-notice">{notice}</p>}
    <div className={styles.filters}><input aria-label="Search suppliers" value={query} onChange={e => setQuery(e.target.value)} maxLength={100} placeholder="Search…"/></div>
    <div className={`table-wrap ${recordTable.adaptive}`}><table role="table"><thead role="rowgroup"><tr role="row"><th role="columnheader">Supplier</th><th role="columnheader">Phone</th><th role="columnheader">Terms</th>{canReadMoney && <th role="columnheader" className={styles.money}>We owe</th>}<th role="columnheader"><span className={styles.srOnly}>Actions</span></th></tr></thead>
      <tbody role="rowgroup">{rows.map(row => <tr role="row" key={row.id}><td role="cell" data-card-main data-label="Supplier"><b>{row.name}</b>{(row.contact || row.companyName) && <small className={styles.subtitle}>{row.contact || row.companyName}</small>}</td><td role="cell" data-label="Phone">{row.phone || '—'}</td><td role="cell" data-label="Terms">{row.terms || '—'}</td>
      {canReadMoney && <td role="cell" data-label="We owe" className={styles.money}><b className={Number(row.balance) > 0 ? styles.balance : ''}>LKR {row.balance}</b></td>}
      <td role="cell" data-card-actions><div className={styles.rowActions}>
        {canPay && <button type="button" className="primary-link" disabled={!row.dues.length} onClick={() => setModal({ kind: 'pay', row })}>Pay</button>}
        {canView && <button type="button" className="outline-button" onClick={() => setModal({ kind: 'statement', row })}>Statement</button>}
        <button type="button" className="outline-button" onClick={() => setModal({ kind: 'edit', row })}>Edit</button>
        <button type="button" className="outline-button bw-ui-danger" onClick={() => setModal({ kind: 'archive', row })}>Archive</button>
      </div></td></tr>)}</tbody></table>
      {!rows.length && <p className="table-empty">{q ? 'No suppliers match your search.' : 'No suppliers yet.'}</p>}
    </div>
    {modal?.kind === 'statement' ? <StatementDialog row={modal.row} onClose={() => setModal(null)}/> : modal && <SupplierDialog modal={modal} userId={userId} cashSession={cashSession} onClose={() => setModal(null)} onSaved={message => { setModal(null); setNotice(message); router.refresh(); }}/>}
  </div>;
}

function SupplierDialog({ modal, userId, cashSession, onClose, onSaved }: { modal: Modal; userId: string; cashSession: CashSession | null; onClose: () => void; onSaved: (notice: string) => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  const row = 'row' in modal ? modal.row : undefined;
  const [division, setDivision] = useState(row?.dues.length === 1 ? row.dues[0].id : '');
  const due = row?.dues.find(d => d.id === division)?.amount || '';
  const [amount, setAmount] = useState(due);
  const [method, setMethod] = useState('bank_transfer');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const retry = useRef<{ signature: string; id: string } | null>(null);
  const inFlight = useRef(false);
  const cashAvailable = !!division && cashSession?.divisionId === division;
  useEffect(() => { const element = ref.current; element?.showModal(); return () => element?.close(); }, []);

  async function submit(e: FormEvent<HTMLFormElement>) {
    if (modal.kind === 'statement') return;
    e.preventDefault();
    if (inFlight.current) return;
    inFlight.current = true; setBusy(true); setError('');
    const data = Object.fromEntries(new FormData(e.currentTarget).entries());
    try {
      let endpoint = '/api/suppliers';
      let requestMethod = 'POST';
      let payload: object = data;
      let headers: Record<string,string> = { 'Content-Type': 'application/json' };
      if (modal.kind === 'pay') {
        if (!/^[0-9]+(?:\.[0-9]{1,2})?$/.test(amount) || Number(amount) <= 0 || !due || Number(amount) > Number(due)) throw Error('Enter an amount no higher than the outstanding balance.');
        if (method === 'cash' && !cashAvailable) throw Error('Open a cash register for this division before recording cash.');
        endpoint = '/api/payments/supplier';
        const record = { supplierId: modal.row.id, divisionId: division, amount, method, notes: String(data.notes || ''), applyToOpenPurchasesOnly: true, ...(method === 'cash' && cashSession ? { cashSessionId: cashSession.id } : {}) };
        const signature = JSON.stringify(record);
        if (retry.current?.signature !== signature) retry.current = { signature, id: crypto.randomUUID() };
        payload = { ...record, paymentId: retry.current.id };
        if (method === 'cash') headers = { ...headers, ...cashSessionDeviceHeaders(userId) };
      } else if (modal.kind !== 'new') {
        requestMethod = 'PATCH';
        payload = modal.kind === 'archive' ? { id: modal.row.id, archive: true } : { id: modal.row.id, details: data };
      }
      const response = await fetch(endpoint, { method: requestMethod, credentials: 'same-origin', headers, body: JSON.stringify(payload) });
      const result = await response.json() as { error?: string; payment?: { receiptNumber: string } };
      if (!response.ok) throw Error(result.error || 'The change could not be saved.');
      onSaved(modal.kind === 'pay' ? `Payment recorded${result.payment?.receiptNumber ? ': ' + result.payment.receiptNumber : ''}.` : modal.kind === 'archive' ? 'Supplier archived.' : 'Supplier saved.');
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'Could not save. Please try again.'); }
    finally { inFlight.current = false; setBusy(false); }
  }

  const title = modal.kind === 'new' ? 'New supplier' : (modal.kind === 'edit' ? 'Edit supplier' : modal.kind === 'archive' ? 'Archive supplier' : 'Pay supplier') + ' – ' + row?.name;
  return <dialog ref={ref} className={styles.dialog} aria-labelledby="supplier-dialog-title" onCancel={e => { e.preventDefault(); if (!busy) onClose(); }}>
    <form onSubmit={submit}>
      <div className={styles.header}><h2 id="supplier-dialog-title">{title}</h2><button type="button" className="text-button" disabled={busy} onClick={onClose}>Close</button></div>
      <div className={styles.fields}>
        {modal.kind === 'pay' ? <>
          {modal.row.dues.length > 1 && <label>Division<select value={division} onChange={e => { const id = e.target.value; setDivision(id); setAmount(modal.row.dues.find(d => d.id === id)?.amount || ''); if (method === 'cash' && cashSession?.divisionId !== id) setMethod('bank_transfer'); }} required>
            <option value="">Select division</option>{modal.row.dues.map(d => <option key={d.id} value={d.id}>{names[d.id] || d.id} · LKR {d.amount}</option>)}</select></label>}
          <label>Amount<input type="number" min="0.01" step="0.01" max={due || undefined} value={amount} onChange={e => setAmount(e.target.value)} required/></label>
          <label>Method<select value={method} onChange={e => setMethod(e.target.value)}><option value="cash" disabled={!cashAvailable}>Cash{cashAvailable ? ' · ' + cashSession?.registerName : ' · open matching register'}</option><option value="bank_transfer">Bank transfer</option><option value="card">Card terminal</option></select></label>
          <label className={styles.full}>Reference / note<input name="notes" maxLength={500}/></label>
          <p className={styles.full}>Outstanding: LKR {due || modal.row.balance}. This records a payment you have made; it does not send money.</p>
        </> : modal.kind === 'archive' ? <p className={styles.full}>Archive {row?.name}? Purchase and payment history will be kept.</p> : <>
          <label className={styles.full}>Company name<input name="name" defaultValue={row?.name} maxLength={120} required/></label>
          <label>Contact person<input name="contact" defaultValue={row?.contact} maxLength={120}/></label>
          <label>Phone<input name="phone" defaultValue={row?.phone} maxLength={40}/></label>
          <label>WhatsApp<input name="whatsapp" defaultValue={row?.whatsapp} maxLength={40}/></label>
          <label>Email<input type="email" name="email" defaultValue={row?.email} maxLength={254}/></label>
          <label>Payment terms<input name="terms" defaultValue={row?.terms} maxLength={160}/></label>
          <input type="hidden" name="companyName" value={row?.companyName || ''}/>
          <label className={styles.full}>Address<textarea name="address" defaultValue={row?.address} maxLength={500}/></label>
          <label className={styles.full}>Notes<textarea name="notes" defaultValue={row?.notes} maxLength={500}/></label>
        </>}
      </div>
      {error && <p className="form-error" role="alert">{error}</p>}
      <footer className={styles.actions}><button type="button" className="outline-button" onClick={onClose} disabled={busy}>Cancel</button><button className="primary-link" disabled={busy}>{busy ? 'Saving…' : modal.kind === 'pay' ? 'Record payment' : modal.kind === 'new' ? 'Create' : modal.kind === 'edit' ? 'Save' : 'Archive supplier'}</button></footer>
    </form>
  </dialog>;
}

function StatementDialog({ row, onClose }: { row: Supplier; onClose: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  const [data, setData] = useState<{ due: string; rows: AccountStatementRow[] }>();
  const [error, setError] = useState('');
  useEffect(() => {
    const d = ref.current, controller = new AbortController();
    d?.showModal();
    fetch('/api/suppliers?statement=' + encodeURIComponent(row.id), { signal: controller.signal }).then(async response => {
      const body = await response.json();
      if (!response.ok) throw Error(body.error || 'Statement unavailable.');
      if (!controller.signal.aborted) setData(body);
    }).catch(e => { if (!controller.signal.aborted) setError(e instanceof Error ? e.message : 'Statement unavailable.'); });
    return () => { controller.abort(); d?.close(); };
  }, [row.id]);
  const date = new Intl.DateTimeFormat('en-LK', { dateStyle: 'medium', timeZone: 'Asia/Colombo' });
  return <dialog ref={ref} className={styles.dialog + ' ' + styles.statement} aria-labelledby="supplier-statement-title" onCancel={e => { e.preventDefault(); onClose(); }}>
    <div className={styles.header}><h2 id="supplier-statement-title">Statement – {row.name}</h2><button type="button" className="text-button" onClick={onClose}>Close</button></div>
    {error ? <p role="alert">{error}</p> : !data ? <p role="status">Loading statement…</p> : <>
      <div className="table-wrap"><table><thead><tr><th>Date</th><th>Details</th><th className={styles.money}>Purchases</th><th className={styles.money}>Paid</th></tr></thead>
        <tbody>{data.rows.map(entry => <tr key={entry.id}><td>{date.format(new Date(entry.occurredAt))}</td><td>{entry.description} · {entry.reference}</td><td className={styles.money}>{Number(entry.increaseAmount) > 0 ? 'LKR ' + entry.increaseAmount : '—'}</td><td className={styles.money}>{Number(entry.decreaseAmount) > 0 ? 'LKR ' + entry.decreaseAmount : '—'}</td></tr>)}</tbody></table>
        {!data.rows.length && <p className="table-empty">No account activity recorded yet.</p>}
      </div>
      <p><b>Balance owed: LKR {data.due}</b></p>
      <footer className={styles.actions}><button type="button" className="primary-link" onClick={() => window.print()}>Print</button></footer>
    </>}
  </dialog>;
}
