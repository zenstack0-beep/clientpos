'use client';

import Link from 'next/link';
import { useMemo, useState, type FormEvent } from 'react';
import { serviceContractCommandSchema, serviceContractCreateSchema, type ServiceContractCommand } from '@/lib/validation/service-contracts';
import { businessDateToday } from '@/lib/timezone';

export type ContractLocationOption = { id: string; customerId: string; customerName: string; name: string; address: string };
export type ServiceEmployeeOption = { id: string; name: string; role: string };
export type ServiceContractRow = {
  id: string; contractNumber: string; customerId: string; customerName: string; serviceLocationId: string; serviceLocationName: string;
  serviceAddress: string; monthlyFee: string; billingFrequency: 'monthly' | 'quarterly' | 'annually'; billingDay: number; startDate: string;
  endDate?: string; serviceFrequency: 'weekly' | 'fortnightly' | 'monthly' | 'quarterly'; assignedEmployeeId?: string;
  assignedEmployeeName?: string; paymentTerms: string; status: 'active' | 'suspended' | 'cancelled'; isCurrent: boolean;
  revision: number; suspensionReason?: string; createdAt: string;
};
export type ServiceContractEventRow = { id: string; contractId: string; eventType: string; actorName: string; summary: string; reason?: string; occurredAt: string };
type ContractAction = 'renew' | 'suspend' | 'resume' | 'cancel';
const currency = new Intl.NumberFormat('en-LK', { style: 'currency', currency: 'LKR', minimumFractionDigits: 2 });
const today = () => businessDateToday();
const tomorrow = () => {
  const [year, month, day] = today().split('-').map(Number);
  return new Date(Date.UTC(year, month - 1, day + 1)).toISOString().slice(0, 10);
};
const readable = (value: string) => value.replaceAll('_', ' ');

function visibleStatus(contract: ServiceContractRow) {
  return contract.status === 'active' && contract.endDate && contract.endDate < today() ? 'expired' : contract.status;
}

export function ServiceContractWorkspace({ initialContracts, initialEvents, locations, employees }: {
  initialContracts: ServiceContractRow[]; initialEvents: ServiceContractEventRow[]; locations: ContractLocationOption[]; employees: ServiceEmployeeOption[];
}) {
  const [contracts, setContracts] = useState(initialContracts);
  const [events, setEvents] = useState(initialEvents);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [actionDraft, setActionDraft] = useState<{ contractId: string; action: ContractAction } | null>(null);
  const eventsByContract = useMemo(() => {
    const map = new Map<string, ServiceContractEventRow[]>();
    for (const event of events) map.set(event.contractId, [...(map.get(event.contractId) || []), event]);
    return map;
  }, [events]);
  const currentLocations = locations.filter(location => !contracts.some(contract => contract.serviceLocationId === location.id && contract.isCurrent));

  async function create(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    setBusy(true); setMessage('');
    const form = event.currentTarget, data = new FormData(form), locationId = String(data.get('serviceLocationId') || ''), location = locations.find(row => row.id === locationId);
    if (!location) { setMessage('Choose an active customer location.'); setBusy(false); return; }
    const parsed = serviceContractCreateSchema.safeParse({
      contractId: crypto.randomUUID(), eventId: crypto.randomUUID(), divisionId: 'aquarium-service', customerId: location.customerId,
      serviceLocationId: location.id, monthlyFee: String(data.get('monthlyFee') || ''), billingFrequency: String(data.get('billingFrequency') || ''),
      billingDay: Number(data.get('billingDay')), startDate: String(data.get('startDate') || ''), ...(String(data.get('endDate') || '') ? { endDate: String(data.get('endDate')) } : {}),
      serviceFrequency: String(data.get('serviceFrequency') || ''), ...(String(data.get('assignedEmployeeId') || '') ? { assignedEmployeeId: String(data.get('assignedEmployeeId')) } : {}),
      paymentTerms: String(data.get('paymentTerms') || '')
    });
    if (!parsed.success) { setMessage('Check the fee, dates, service frequency, and assigned employee.'); setBusy(false); return; }
    try {
      const response = await fetch('/api/service/contracts', { method: 'POST', headers: { 'Content-Type': 'application/json' }, credentials: 'same-origin', body: JSON.stringify(parsed.data) });
      const body = await response.json().catch(() => ({})) as { contract?: ServiceContractRow; error?: string };
      if (!response.ok || !body.contract) { setMessage(body.error || 'The contract was not saved.'); return; }
      setContracts(current => [body.contract!, ...current]); form.reset(); setMessage('Service contract created. No invoice was generated.');
    } catch { setMessage('Could not reach the server. Reconnect and retry.'); }
    finally { setBusy(false); }
  }

  async function command(contract: ServiceContractRow, payload: Record<string, unknown>, eventType: string, reason?: string) {
    if (busy) return;
    setBusy(true); setMessage('');
    const parsed = serviceContractCommandSchema.safeParse({ action: eventType, contractId: contract.id, eventId: crypto.randomUUID(), expectedRevision: contract.revision, ...payload });
    if (!parsed.success) { setMessage('Check the contract update details.'); setBusy(false); return; }
    try {
      const response = await fetch(`/api/service/contracts/${contract.id}`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, credentials: 'same-origin', body: JSON.stringify(parsed.data satisfies ServiceContractCommand) });
      const body = await response.json().catch(() => ({})) as { contract?: ServiceContractRow; error?: string };
      if (!response.ok || !body.contract) { setMessage(body.error || 'The contract change was not saved.'); return; }
      setContracts(current => current.map(row => row.id === contract.id ? body.contract! : row));
      const summaries: Record<string, string> = { update: 'Contract terms updated', renew: 'Contract renewed', suspend: 'Contract suspended', resume: 'Contract resumed', cancel: 'Contract cancelled' };
      setEvents(current => [{ id: crypto.randomUUID(), contractId: contract.id, eventType, actorName: 'You', summary: summaries[eventType] || 'Contract updated', ...(reason ? { reason } : {}), occurredAt: new Date().toISOString() }, ...current]);
      setActionDraft(null); setMessage(eventType === 'renew' ? 'Contract renewed. No invoice was generated.' : summaries[eventType] || 'Contract updated.');
    } catch { setMessage('Could not reach the server. Reconnect and retry.'); }
    finally { setBusy(false); }
  }

  function updateTerms(contract: ServiceContractRow, event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    void command(contract, {
      monthlyFee: String(data.get('monthlyFee') || ''), billingFrequency: String(data.get('billingFrequency') || ''),
      billingDay: Number(data.get('billingDay')), startDate: String(data.get('startDate') || ''),
      endDate: String(data.get('endDate') || '') || null, serviceFrequency: String(data.get('serviceFrequency') || ''),
      assignedEmployeeId: String(data.get('assignedEmployeeId') || '') || null, paymentTerms: String(data.get('paymentTerms') || '')
    }, 'update');
  }

  function submitAction(contract: ServiceContractRow, event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!actionDraft) return;
    const data = new FormData(event.currentTarget), action = actionDraft.action;
    if (action === 'renew') void command(contract, { newEndDate: String(data.get('newEndDate') || ''), monthlyFee: String(data.get('monthlyFee') || '') || undefined, reason: String(data.get('reason') || '') }, action);
    else {
      const reason = String(data.get('reason') || '');
      void command(contract, { ...(reason ? { reason } : {}) }, action, reason || undefined);
    }
  }

  return <>
    {message && <p className="form-message" role="status">{message}</p>}
    <section className="form-panel">
      <div className="form-panel-head"><div><h3>Create a monthly service contract</h3><p>One current contract can cover each saved location. Billing remains manual until invoice policy is configured.</p></div><Link className="outline-button" href="/dashboard/service/locations">Manage locations</Link></div>
      {!currentLocations.length ? <p className="table-empty">Create a customer service location before adding a contract.</p> : <form className="service-create-form" onSubmit={event => void create(event)}>
        <label>Customer location<select name="serviceLocationId" required defaultValue=""><option value="" disabled>Select a location</option>{currentLocations.map(location => <option key={location.id} value={location.id}>{location.customerName} · {location.name}</option>)}</select></label>
        <label>Monthly service fee (LKR)<input name="monthlyFee" type="number" min="0.01" step="0.01" required placeholder="0.00"/></label>
        <label>Billing frequency<select name="billingFrequency" defaultValue="monthly"><option value="monthly">Monthly</option><option value="quarterly">Quarterly</option><option value="annually">Annually</option></select></label>
        <label>Billing day<input name="billingDay" type="number" min="1" max="31" defaultValue="1" required/></label>
        <label>Contract start<input name="startDate" type="date" required/></label>
        <label>Contract end<input name="endDate" type="date"/></label>
        <label>Service frequency<select name="serviceFrequency" defaultValue="monthly"><option value="weekly">Weekly</option><option value="fortnightly">Fortnightly</option><option value="monthly">Monthly</option><option value="quarterly">Quarterly</option></select></label>
        <label>Assigned employee<select name="assignedEmployeeId" defaultValue=""><option value="">Unassigned</option>{employees.map(employee => <option key={employee.id} value={employee.id}>{employee.name}</option>)}</select></label>
        <label className="service-wide">Payment terms<input name="paymentTerms" minLength={2} maxLength={120} defaultValue="Due on receipt" required/></label>
        <button className="primary-button" disabled={busy}>{busy ? 'Saving…' : 'Create contract'}</button>
      </form>}
    </section>
    <section className="service-job-list">
      <header><div><h2>Service agreements</h2><p>{contracts.length} contract{contracts.length === 1 ? '' : 's'}</p></div><span>All changes keep a history</span></header>
      {!contracts.length && <p className="table-empty">No service contracts yet.</p>}
      {contracts.map(contract => {
        const status = visibleStatus(contract), history = eventsByContract.get(contract.id) || [];
        const canRenew = status !== 'cancelled';
        return <article className="service-job-card service-contract-card" key={contract.id}>
          <header className="service-job-head"><div><span className="service-job-number">{contract.contractNumber}</span><h3>{contract.customerName}</h3><p>{contract.serviceLocationName} · {contract.serviceAddress}</p></div><span className={`service-job-status status-${status}`}>{readable(status)}</span></header>
          <div className="service-job-meta"><span><b>Monthly fee</b>{currency.format(Number(contract.monthlyFee))}</span><span><b>Billing</b>{readable(contract.billingFrequency)} · day {contract.billingDay}</span><span><b>Service</b>{readable(contract.serviceFrequency)}</span><span><b>Employee</b>{contract.assignedEmployeeName || 'Unassigned'}</span><span><b>Term</b>{contract.startDate}{contract.endDate ? ` – ${contract.endDate}` : ' · ongoing'}</span><span><b>Payment terms</b>{contract.paymentTerms}</span></div>
          {contract.suspensionReason && status === 'suspended' && <p className="service-job-description">Suspension reason: {contract.suspensionReason}</p>}
          {status !== 'cancelled' && <details className="service-history"><summary>Edit contract terms</summary><form className="service-update-form" onSubmit={event => updateTerms(contract, event)}>
            <label>Monthly fee (LKR)<input name="monthlyFee" type="number" min="0.01" step="0.01" defaultValue={contract.monthlyFee} required/></label>
            <label>Billing frequency<select name="billingFrequency" defaultValue={contract.billingFrequency}><option value="monthly">Monthly</option><option value="quarterly">Quarterly</option><option value="annually">Annually</option></select></label>
            <label>Billing day<input name="billingDay" type="number" min="1" max="31" defaultValue={contract.billingDay} required/></label>
            <label>Service frequency<select name="serviceFrequency" defaultValue={contract.serviceFrequency}><option value="weekly">Weekly</option><option value="fortnightly">Fortnightly</option><option value="monthly">Monthly</option><option value="quarterly">Quarterly</option></select></label>
            <label>Contract start<input name="startDate" type="date" defaultValue={contract.startDate} required/></label>
            <label>Contract end<input name="endDate" type="date" defaultValue={contract.endDate || ''}/></label>
            <label>Assigned employee<select name="assignedEmployeeId" defaultValue={contract.assignedEmployeeId || ''}><option value="">Unassigned</option>{employees.map(employee => <option key={employee.id} value={employee.id}>{employee.name}</option>)}</select></label>
            <label>Payment terms<input name="paymentTerms" defaultValue={contract.paymentTerms} minLength={2} maxLength={120} required/></label>
            <button className="primary-button" disabled={busy}>{busy ? 'Saving…' : 'Save contract terms'}</button>
          </form></details>}
          {status !== 'cancelled' && <div className="service-action-row">
            {canRenew && <button className="outline-button" type="button" disabled={busy} onClick={() => setActionDraft({ contractId: contract.id, action: 'renew' })}>Renew</button>}
            {status === 'active' && <button className="outline-button" type="button" disabled={busy} onClick={() => setActionDraft({ contractId: contract.id, action: 'suspend' })}>Suspend</button>}
            {contract.status === 'suspended' && <button className="outline-button" type="button" disabled={busy} onClick={() => setActionDraft({ contractId: contract.id, action: 'resume' })}>Resume</button>}
            <button className="outline-button" type="button" disabled={busy} onClick={() => setActionDraft({ contractId: contract.id, action: 'cancel' })}>Cancel</button>
          </div>}
          {actionDraft?.contractId === contract.id && <form className="service-update-form service-action-form" onSubmit={event => submitAction(contract, event)}>
            <h4>{readable(actionDraft.action)} contract</h4>
            {actionDraft.action === 'renew' ? <><label>New end date<input name="newEndDate" type="date" required min={tomorrow()}/></label><label>New monthly fee (optional)<input name="monthlyFee" type="number" min="0.01" step="0.01" placeholder={contract.monthlyFee}/></label><label className="service-wide">Renewal note<input name="reason" maxLength={300} placeholder="Optional note"/></label></> : actionDraft.action !== 'resume' ? <label className="service-wide">Reason<textarea name="reason" required minLength={3} maxLength={300}/></label> : <label className="service-wide">Resume note<input name="reason" maxLength={300} placeholder="Optional note"/></label>}
            <div className="service-action-row"><button className="primary-button" disabled={busy}>{busy ? 'Saving…' : `Confirm ${actionDraft.action}`}</button><button className="outline-button" type="button" disabled={busy} onClick={() => setActionDraft(null)}>Keep contract unchanged</button></div>
          </form>}
          <details className="service-history"><summary>Contract history · {history.length} event{history.length === 1 ? '' : 's'}</summary>{history.length ? <ol>{history.map(item => <li key={item.id}><b>{item.summary}</b><small>{new Date(item.occurredAt).toLocaleString('en-LK', { timeZone: 'Asia/Colombo', dateStyle: 'medium', timeStyle: 'short' })} · {item.actorName}</small>{item.reason && <p>{item.reason}</p>}</li>)}</ol> : <p>No contract events.</p>}</details>
        </article>;
      })}
    </section>
  </>;
}
