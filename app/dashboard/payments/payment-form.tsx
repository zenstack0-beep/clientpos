'use client';

import { useState, type FormEvent } from 'react';
import { useRouter } from 'next/navigation';
import { commitOfflineOperation } from '@/lib/offline/outbox';
import { getLocalDatabase } from '@/lib/offline/database';
import { cashSessionDeviceHeaders, syncPendingOperations } from '@/lib/offline/sync-client';

type Party = { id: string; name: string; balance: string };
type CashSession = { id: string; registerName: string; divisionId: string };
type Props = { kind: 'customer' | 'supplier'; parties: Party[]; userId: string; canPay: boolean; cashSession: CashSession | null };

export function PaymentForm({ kind, parties, userId, canPay, cashSession }: Props) {
  const router = useRouter();
  const [open, setOpen] = useState(false), [partyId, setPartyId] = useState(''), [amount, setAmount] = useState(''), [method, setMethod] = useState<'cash'|'card'|'bank_transfer'>(cashSession?.divisionId === 'aquarium-shop' ? 'cash' : 'bank_transfer'), [divisionId, setDivisionId] = useState('aquarium-shop');
  const [error, setError] = useState(''), [notice, setNotice] = useState(''), [busy, setBusy] = useState(false);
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
        if (!queued) router.refresh();
      };
      if (!navigator.onLine) { await saveOffline(); return; }
      let response: Response;
      try { response = await fetch(endpoint, { method: 'POST', headers: { 'Content-Type': 'application/json', ...(method === 'cash' ? cashSessionDeviceHeaders(userId) : {}) }, credentials: 'same-origin', body: JSON.stringify(record) }); }
      catch { await saveOffline(); return; }
      const result = await response.json() as { payment?: { receiptNumber: string; amount: string; appliedAmount: string; advanceAmount: string }; error?: string };
      if (!response.ok) { if (response.status >= 500) { await saveOffline(); return; } throw new Error(result.error || 'Payment could not be posted.'); }
      setNotice(`${result.payment?.receiptNumber || 'Payment'} recorded · LKR ${result.payment?.amount || amount} applied · advance LKR ${result.payment?.advanceAmount || '0.00'}`);
      setAmount(''); router.refresh();
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'Payment could not be saved.'); }
    finally { setBusy(false); }
  }

  const cashAvailable = !!cashSession && cashSession.divisionId === divisionId;
  return <section className="form-panel"><div className="form-panel-head"><div><h3>{kind === 'customer' ? 'Receive customer payment' : 'Pay supplier'}</h3><p>Payments allocate against the oldest open invoices in the selected division. Any excess is recorded as an advance.</p>{notice && <p className="sync-notice" role="status">{notice}</p>}</div><button type="button" className="outline-button" onClick={() => setOpen(!open)}>{open ? 'Close' : kind === 'customer' ? 'Receive payment' : 'Record payment'}</button></div>{open && <form className="payment-form" onSubmit={submit}><label>{kind === 'customer' ? 'Customer' : 'Supplier'}<select value={partyId} onChange={event => setPartyId(event.target.value)} required><option value="">Select account</option>{parties.map(party => <option key={party.id} value={party.id}>{party.name} · outstanding LKR {party.balance}</option>)}</select></label><label>Division<select value={divisionId} onChange={event => { const value = event.target.value; setDivisionId(value); if (method === 'cash' && cashSession?.divisionId !== value) setMethod('bank_transfer'); }}><option value="aquarium-shop">Aquarium Shop</option><option value="fish-farm">Fish Farm</option><option value="aquarium-service">Aquarium Service</option></select></label><label>Amount<input value={amount} onChange={event => setAmount(event.target.value)} type="number" min="0.01" step="0.01" required /></label><label>Method<select value={method} onChange={event => setMethod(event.target.value as typeof method)}><option value="cash" disabled={!cashAvailable}>Cash{cashAvailable ? ` · ${cashSession.registerName}` : ' · open a matching cash session first'}</option><option value="bank_transfer">Bank transfer</option><option value="card">Card terminal</option></select>{!cashAvailable && <small><a href="/dashboard/cash-registers">Open a cash register session</a></small>}</label>{method === 'cash' ? <p className="purchase-hint payment-wide">This cash payment is linked to your open {cashSession?.registerName} session. <a href="/dashboard/cash-registers">View cash registers</a></p> : <p className="purchase-hint payment-wide">This payment is recorded as unverified. Card numbers and payment credentials are not collected.</p>}{error && <p className="form-error payment-wide" role="alert">{error}</p>}<button className="primary-link form-submit payment-wide" disabled={busy}>{busy ? 'Saving…' : 'Save payment'}</button></form>}</section>;
}
