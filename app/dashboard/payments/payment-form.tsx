'use client';

import { useEffect, useState, type FormEvent } from 'react';
import { money } from '@/lib/financial/decimal';
import styles from './payment-form.module.css';
import { useRouter } from 'next/navigation';
import { commitOfflineOperation } from '@/lib/offline/outbox';
import { getLocalDatabase } from '@/lib/offline/database';
import { cashSessionDeviceHeaders, syncPendingOperations } from '@/lib/offline/sync-client';

type Party = { id: string; name: string; balance: string };
type CashSession = { id: string; registerName: string; divisionId: string };
type Props = { kind: 'customer' | 'supplier'; parties: Party[]; userId: string; canPay: boolean; cashSession: CashSession | null; offline?: boolean };
type BalanceRead = { key: string; status: 'ready'; amount: string } | { key: string; status: 'unavailable' };

export function PaymentForm({ kind, parties, userId, canPay, cashSession, offline = false }: Props) {
  const router = useRouter();
  const [open, setOpen] = useState(false), [partyId, setPartyId] = useState(''), [amount, setAmount] = useState(''), [method, setMethod] = useState<'cash'|'card'|'bank_transfer'>(cashSession?.divisionId === 'aquarium-shop' ? 'cash' : 'bank_transfer'), [divisionId, setDivisionId] = useState('aquarium-shop');
  const [error, setError] = useState(''), [notice, setNotice] = useState(''), [busy, setBusy] = useState(false);
  const [balanceRevision, setBalanceRevision] = useState(0);
  const [balanceRead, setBalanceRead] = useState<BalanceRead | null>(null);
  const selectedParty = parties.find(party => party.id === partyId);
  const selectedCustomer = kind === 'customer' ? selectedParty?.id : undefined;
  const balanceKey = selectedCustomer ? `${selectedCustomer}:${balanceRevision}` : '';
  const currentBalance = balanceRead?.key === balanceKey ? balanceRead : null;

  useEffect(() => {
    if (!canPay || !open || !selectedCustomer || offline) return;
    const controller = new AbortController();
    const customerId = selectedCustomer;
    async function refreshBalance() {
      try {
        const query = new URLSearchParams({ customerId });
        const response = await fetch(`/api/payments/customer?${query}`, { cache: 'no-store', signal: controller.signal });
        if (!response.ok) throw new Error('Customer balance unavailable');
        const data: { customerId?: string; outstandingAmount?: string } = await response.json();
        if (data.customerId !== customerId || typeof data.outstandingAmount !== 'string') throw new Error('Customer balance unavailable');
        if (!controller.signal.aborted) setBalanceRead({ key: balanceKey, status: 'ready', amount: money(data.outstandingAmount).toFixed(2) });
      } catch {
        if (!controller.signal.aborted) setBalanceRead({ key: balanceKey, status: 'unavailable' });
      }
    }
    void refreshBalance();
    return () => controller.abort();
  }, [balanceKey, canPay, offline, open, selectedCustomer]);

  if (!canPay) return null;

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); setBusy(true); setError(''); setNotice('');
    try {
      if (!partyId || !Number(amount) || Number(amount) <= 0) throw new Error('Select an account and enter a positive amount.');
      if (method === 'cash' && (!cashSession || cashSession.divisionId !== divisionId)) throw new Error('Open a cash register session for the selected division before taking cash.');
      const paymentId = crypto.randomUUID();
      const record = { paymentId, divisionId, ...(method === 'cash' && cashSession ? { cashSessionId: cashSession.id } : {}), ...(kind === 'customer' ? { customerId: partyId } : { supplierId: partyId }), amount, method, originMode: navigator.onLine ? 'online' : 'offline', notes: '' };
      const endpoint = `/api/payments/${kind}`;
      const operationKind = kind === 'customer' ? 'customer.payment' as const : 'supplier.payment' as const;
      const saveOffline = async () => {
        const collection = kind === 'customer' ? 'customer_payments' : 'supplier_payments';
        await commitOfflineOperation({
          operation: { operationId: paymentId, createdByUserId: userId, schemaVersion: 1, kind: operationKind, divisionId, payload: { recordId: paymentId, record } },
          projections: [{ collection, id: paymentId, divisionId, data: { id: paymentId, amount, partyName: parties.find(party => party.id === partyId)?.name || '', status: 'pending-sync', occurredAt: new Date().toISOString() }, serverRevision: 0, updatedAt: 0 }]
        });
        window.dispatchEvent(new CustomEvent('bw-local-data-updated'));
        window.dispatchEvent(new CustomEvent('bw-outbox-pending'));
        if (navigator.onLine) await syncPendingOperations(userId);
        const queued = await getLocalDatabase().outbox.get(paymentId);
        if (queued?.status === 'conflict' || queued?.status === 'rejected') setNotice(`Saved locally; review required before posting: ${queued.lastError || 'the server needs more information.'}`);
        else setNotice(queued ? 'Payment saved locally and pending synchronization.' : 'Payment synchronized.');
        setAmount('');
        if (!queued) { setBalanceRevision(current => current + 1); router.refresh(); }
      };
      if (!navigator.onLine) { await saveOffline(); return; }
      let response: Response;
      try { response = await fetch(endpoint, { method: 'POST', headers: { 'Content-Type': 'application/json', ...(method === 'cash' ? cashSessionDeviceHeaders(userId) : {}) }, credentials: 'same-origin', body: JSON.stringify(record) }); }
      catch { await saveOffline(); return; }
      const result = await response.json() as { payment?: { receiptNumber: string; amount: string; appliedAmount: string; advanceAmount: string }; error?: string };
      if (!response.ok) { if (response.status >= 500) { await saveOffline(); return; } throw new Error(result.error || 'Payment could not be posted.'); }
      const receipt = result.payment;
      setNotice(`${receipt?.receiptNumber || 'Payment'} recorded · Received LKR ${receipt?.amount || amount}${receipt?.appliedAmount != null ? ` · Applied to invoices LKR ${receipt.appliedAmount}` : ''}${receipt?.advanceAmount != null ? ` · Advance LKR ${receipt.advanceAmount}` : ''}`);
      setAmount(''); setBalanceRevision(current => current + 1); router.refresh();
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'Payment could not be saved.'); }
    finally { setBusy(false); }
  }

  const cashAvailable = !!cashSession && cashSession.divisionId === divisionId;
  return <section className="form-panel"><div className="form-panel-head"><div><h3>{kind === 'customer' ? 'Receive customer payment' : 'Pay supplier'}</h3><p>Payments allocate against the oldest open invoices in the selected division. Any excess is recorded as an advance.</p>{notice && <p className="sync-notice" role="status">{notice}</p>}</div><button type="button" className="outline-button" disabled={busy} onClick={() => { if (!open) setBalanceRevision(current => current + 1); setOpen(!open); }}>{open ? 'Close' : kind === 'customer' ? 'Receive payment' : 'Record payment'}</button></div>{open && <form className="payment-form" onSubmit={submit}><label>{kind === 'customer' ? 'Customer' : 'Supplier'}<select value={partyId} disabled={busy} onChange={event => { setPartyId(event.target.value); setBalanceRevision(current => current + 1); setAmount(''); setError(''); setNotice(''); }} required><option value="">Select account</option>{parties.map(party => <option key={party.id} value={party.id}>{party.name} · outstanding LKR {party.balance}</option>)}</select></label><label>Division<select disabled={busy} value={divisionId} onChange={event => { const value = event.target.value; setDivisionId(value); if (method === 'cash' && cashSession?.divisionId !== value) setMethod('bank_transfer'); }}><option value="aquarium-shop">Aquarium Shop</option><option value="fish-farm">Fish Farm</option><option value="aquarium-service">Aquarium Service</option></select></label><label>{kind === 'customer' ? 'Amount received' : 'Amount'}<input disabled={busy} value={amount} onChange={event => setAmount(event.target.value)} type="number" min="0.01" step="0.01" required /></label><label>Method<select disabled={busy} value={method} onChange={event => setMethod(event.target.value as typeof method)}><option value="cash" disabled={!cashAvailable}>Cash{cashAvailable ? ` · ${cashSession.registerName}` : ' · open a matching cash session first'}</option><option value="bank_transfer">Bank transfer</option><option value="card">Card terminal</option></select>{!cashAvailable && <small><a href="/dashboard/cash-registers">Open a cash register session</a></small>}</label>{selectedCustomer && selectedParty && <aside className={`payment-wide ${styles.balance}`} aria-live="polite">
    <div><span>Outstanding balance</span><strong>{currentBalance?.status === 'ready' ? `LKR ${currentBalance.amount}` : `LKR ${money(selectedParty.balance).toFixed(2)}`}</strong></div>
    <p>{offline ? 'Last saved balance. Pending offline payments are not deducted yet.' : currentBalance?.status === 'unavailable' ? 'Live balance unavailable. Showing the last loaded amount.' : currentBalance?.status === 'ready' ? 'Total across all divisions. This payment applies to invoices in the selected division.' : 'Checking the current balance…'}</p>
  </aside>}{method === 'cash' ? <p className="purchase-hint payment-wide">This cash payment is linked to your open {cashSession?.registerName} session. <a href="/dashboard/cash-registers">View cash registers</a></p> : <p className="purchase-hint payment-wide">This payment is recorded as unverified. Card numbers and payment credentials are not collected.</p>}{error && <p className="form-error payment-wide" role="alert">{error}</p>}<button className="primary-link form-submit payment-wide" disabled={busy}>{busy ? 'Saving…' : 'Save payment'}</button></form>}</section>;
}
