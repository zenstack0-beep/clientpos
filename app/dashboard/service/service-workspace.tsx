'use client';

import Link from 'next/link';
import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { commitOfflineOperation } from '@/lib/offline/outbox';
import { serviceJobCreateSchema, serviceJobUpdateSchema, type ServiceJobStatus } from '@/lib/validation/service';

export type ServiceJobRow = {
  id: string; divisionId: 'aquarium-service'; jobNumber: string; customerId: string; customerName: string; customerPhone: string; serviceLocationName: string; serviceAddress: string;
  serviceLocationId?: string;
  serviceType: string; scheduledAt?: string; assignedTechnicianId?: string; assignedTechnicianName?: string; description: string;
  checklist: Array<{ id: string; label: string; completed: boolean }>; status: ServiceJobStatus; latestNote?: string;
  customerAcknowledgementName?: string; customerAcknowledgedAt?: string; revision: number; createdAt: string; updatedAt: string;
};
export type ServiceEventRow = { id: string; jobId: string; divisionId: 'aquarium-service'; eventType: string; actorName: string; status: string; summary: string; note?: string; occurredAt: string };
type CustomerOption = { id: string; name: string; phone: string };
type TechnicianOption = { id: string; name: string; role: string };
type ServiceLocationOption = { id: string; customerId: string; customerName: string; name: string; address: string };

const titles: Record<ServiceJobStatus, string> = { pending: 'Pending', scheduled: 'Scheduled', assigned: 'Assigned', in_progress: 'In progress', completed: 'Completed', cancelled: 'Cancelled' };
const transitions: Record<ServiceJobStatus, ServiceJobStatus[]> = {
  pending: ['scheduled', 'assigned', 'in_progress', 'cancelled'], scheduled: ['pending', 'assigned', 'in_progress', 'cancelled'],
  assigned: ['scheduled', 'in_progress', 'cancelled'], in_progress: ['scheduled', 'completed', 'cancelled'], completed: [], cancelled: []
};

function colomboInput(value?: string) {
  if (!value) return '';
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Colombo', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(new Date(value));
  const part = (type: string) => parts.find(item => item.type === type)?.value || '';
  return `${part('year')}-${part('month')}-${part('day')}T${part('hour')}:${part('minute')}`;
}

function colomboIso(value: string): string | null {
  if (!value) return null;
  const timestamp = Date.parse(`${value}:00+05:30`);
  return Number.isFinite(timestamp) ? new Date(timestamp).toISOString() : 'invalid';
}

function localTime(value: string) {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? '—' : date.toLocaleString('en-LK', { timeZone: 'Asia/Colombo', dateStyle: 'medium', timeStyle: 'short' });
}

function jobNumber(id: string) { return `SJ-${id.replaceAll('-', '').slice(0, 16).toUpperCase()}`; }

export function ServiceWorkspace({ initialJobs, initialEvents, customers, technicians, locations, userId, userName, role }: {
  initialJobs: ServiceJobRow[]; initialEvents: ServiceEventRow[]; customers: CustomerOption[]; technicians: TechnicianOption[]; locations: ServiceLocationOption[];
  userId: string; userName: string; role: string;
}) {
  const [jobs, setJobs] = useState(initialJobs);
  const [events, setEvents] = useState(initialEvents);
  const [online, setOnline] = useState(true);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [selectedCustomerId, setSelectedCustomerId] = useState('');
  const [selectedLocationId, setSelectedLocationId] = useState('');
  const [locationName, setLocationName] = useState('');
  const [locationAddress, setLocationAddress] = useState('');
  const selectedLocation = locations.find(location => location.id === selectedLocationId);
  const canAssign = role !== 'service_technician';
  const eventsByJob = useMemo(() => {
    const map = new Map<string, ServiceEventRow[]>();
    for (const event of events) map.set(event.jobId, [...(map.get(event.jobId) || []), event]);
    return map;
  }, [events]);

  useEffect(() => {
    const update = () => setOnline(navigator.onLine);
    update();
    window.addEventListener('online', update);
    window.addEventListener('offline', update);
    return () => { window.removeEventListener('online', update); window.removeEventListener('offline', update); };
  }, []);

  function optimisticEvent(id: string, jobId: string, eventType: string, status: string, summary: string, note?: string): ServiceEventRow {
    return { id, jobId, divisionId: 'aquarium-service', eventType, actorName: userName, status, summary, ...(note ? { note } : {}), occurredAt: new Date().toISOString() };
  }

  function resetCreateForm(form: HTMLFormElement) {
    form.reset(); setSelectedCustomerId(''); setSelectedLocationId(''); setLocationName(''); setLocationAddress('');
  }

  async function saveCreate(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    setBusy(true); setMessage('');
    const form = event.currentTarget;
    const data = new FormData(form);
    const jobId = crypto.randomUUID();
    const eventId = crypto.randomUUID();
    const scheduledAt = colomboIso(String(data.get('scheduledAt') || ''));
    const assignedTechnicianId = String(data.get('assignedTechnicianId') || '') || undefined;
    const checklist = String(data.get('checklist') || '').split('\n').map(label => label.trim()).filter(Boolean).slice(0, 20).map(label => ({ id: crypto.randomUUID(), label }));
    const parsed = serviceJobCreateSchema.safeParse({
      action: 'create', jobId, eventId, divisionId: 'aquarium-service', customerId: String(data.get('customerId') || ''),
      ...(String(data.get('serviceLocationId') || '') ? { serviceLocationId: String(data.get('serviceLocationId')) } : {}),
      serviceLocationName: String(data.get('serviceLocationName') || ''), serviceAddress: String(data.get('serviceAddress') || ''),
      serviceType: String(data.get('serviceType') || ''), ...(scheduledAt ? { scheduledAt } : {}), ...(assignedTechnicianId ? { assignedTechnicianId } : {}),
      description: String(data.get('description') || ''), checklist, occurredAt: new Date().toISOString(), originMode: online ? 'online' : 'offline'
    });
    if (!parsed.success) { setMessage('Check the customer, location, and service details.'); setBusy(false); return; }
    const command = parsed.data;
    const customer = customers.find(row => row.id === command.customerId);
    if (!customer) { setMessage('Choose a customer from the shared customer directory.'); setBusy(false); return; }
    const assigned = technicians.find(row => row.id === command.assignedTechnicianId);
    const now = new Date().toISOString();
    const status: ServiceJobStatus = assigned ? 'assigned' : command.scheduledAt ? 'scheduled' : 'pending';
    const optimistic: ServiceJobRow = {
      id: jobId, divisionId: 'aquarium-service', jobNumber: jobNumber(jobId), customerId: customer.id, customerName: customer.name, customerPhone: customer.phone,
      ...(command.serviceLocationId ? { serviceLocationId: command.serviceLocationId } : {}),
      serviceLocationName: command.serviceLocationName, serviceAddress: command.serviceAddress, serviceType: command.serviceType,
      ...(command.scheduledAt ? { scheduledAt: command.scheduledAt } : {}), ...(assigned ? { assignedTechnicianId: assigned.id, assignedTechnicianName: assigned.name } : {}),
      description: command.description, checklist: command.checklist.map(item => ({ ...item, completed: false })), status, revision: 1, createdAt: now, updatedAt: now
    };
    const createdEvent = optimisticEvent(eventId, jobId, 'created', status, 'Service job created');
    const queue = async () => commitOfflineOperation({
      operation: { operationId: crypto.randomUUID(), createdByUserId: userId, schemaVersion: 1, kind: 'service.job', divisionId: 'aquarium-service', payload: { recordId: jobId, record: command } },
      projections: [
        { collection: 'service_jobs', id: jobId, divisionId: 'aquarium-service', data: optimistic as unknown as Record<string, unknown>, serverRevision: 0, updatedAt: Date.now() },
        ...(role === 'service_technician' ? [] : [{ collection: 'service_job_events', id: eventId, divisionId: 'aquarium-service', data: createdEvent as unknown as Record<string, unknown>, serverRevision: 0, updatedAt: Date.now() }])
      ]
    });
    try {
      if (online) {
        try {
          const response = await fetch('/api/service/jobs', { method: 'POST', headers: { 'Content-Type': 'application/json' }, credentials: 'same-origin', body: JSON.stringify(command) });
          const body = await response.json().catch(() => ({})) as { job?: ServiceJobRow; error?: string };
          if (!response.ok || !body.job) { setMessage(body.error || 'The job was not saved. Review the form and retry.'); setBusy(false); return; }
          setJobs(current => [body.job!, ...current]);
          setEvents(current => [createdEvent, ...current]);
        } catch {
          await queue(); setJobs(current => [optimistic, ...current]); setEvents(current => [createdEvent, ...current]);
          window.dispatchEvent(new Event('bw-outbox-pending'));
          setMessage('Connection was interrupted. The job is saved on this device and will sync when online.'); resetCreateForm(form); setBusy(false); return;
        }
      } else {
        await queue(); setJobs(current => [optimistic, ...current]); setEvents(current => [createdEvent, ...current]);
        window.dispatchEvent(new Event('bw-outbox-pending'));
        setMessage('Job saved on this device. It will sync when online.'); resetCreateForm(form); setBusy(false); return;
      }
      setMessage('Service job saved.'); resetCreateForm(form);
    } catch {
      setMessage('The job could not be saved locally. Keep this page open and retry when storage is available.');
    } finally { setBusy(false); }
  }

  async function saveUpdate(job: ServiceJobRow, event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    setBusy(true); setMessage('');
    const form = event.currentTarget;
    const data = new FormData(form);
    const eventId = crypto.randomUUID();
    const status = String(data.get('status') || job.status) as ServiceJobStatus;
    const scheduledAt = colomboIso(String(data.get('scheduledAt') || ''));
    const completedChecklistIds = data.getAll('completedChecklistIds').map(String);
    const note = String(data.get('note') || '').trim();
    const acknowledgement = String(data.get('customerAcknowledgementName') || '').trim();
    const patch: Record<string, unknown> = {
      action: 'update', jobId: job.id, eventId, divisionId: 'aquarium-service', expectedRevision: job.revision,
      status, scheduledAt, completedChecklistIds,
      ...(canAssign ? { assignedTechnicianId: String(data.get('assignedTechnicianId') || '') || null } : {}),
      ...(note ? { note } : {}), ...(status === 'completed' && acknowledgement ? { customerAcknowledgementName: acknowledgement } : {}),
      occurredAt: new Date().toISOString(), originMode: online ? 'online' : 'offline'
    };
    const parsed = serviceJobUpdateSchema.safeParse(patch);
    if (!parsed.success) { setMessage('Check the status change, cancellation reason, and completed checklist.'); setBusy(false); return; }
    const command = parsed.data;
    const technician = technicians.find(row => row.id === command.assignedTechnicianId);
    const checklist = job.checklist.map(item => ({ ...item, completed: command.completedChecklistIds?.includes(item.id) || false }));
    const now = new Date().toISOString();
    const nextJob: ServiceJobRow = {
      ...job, status: command.status || job.status, scheduledAt: command.scheduledAt || undefined,
      ...(canAssign ? { assignedTechnicianId: technician?.id, assignedTechnicianName: technician?.name } : {}),
      checklist, ...(command.note ? { latestNote: command.note } : {}),
      ...(command.customerAcknowledgementName ? { customerAcknowledgementName: command.customerAcknowledgementName, customerAcknowledgedAt: now } : {}),
      revision: job.revision + 1, updatedAt: now
    };
    const summary = command.status && command.status !== job.status ? `Status changed: ${titles[job.status]} → ${titles[command.status]}` : command.note ? 'Technician note added' : 'Service job updated';
    const eventRow = optimisticEvent(eventId, job.id, 'updated', nextJob.status, summary, command.note);
    const queue = async () => commitOfflineOperation({
      operation: { operationId: crypto.randomUUID(), createdByUserId: userId, schemaVersion: 1, kind: 'service.job', divisionId: 'aquarium-service', payload: { recordId: job.id, record: command } },
      projections: [
        { collection: 'service_jobs', id: job.id, divisionId: 'aquarium-service', data: nextJob as unknown as Record<string, unknown>, serverRevision: job.revision, updatedAt: Date.now() },
        ...(role === 'service_technician' ? [] : [{ collection: 'service_job_events', id: eventId, divisionId: 'aquarium-service', data: eventRow as unknown as Record<string, unknown>, serverRevision: 0, updatedAt: Date.now() }])
      ]
    });
    try {
      if (online) {
        try {
          const response = await fetch(`/api/service/jobs/${job.id}`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, credentials: 'same-origin', body: JSON.stringify(command) });
          const body = await response.json().catch(() => ({})) as { job?: ServiceJobRow; error?: string };
          if (!response.ok || !body.job) { setMessage(body.error || 'The job update was not saved. Reload and review the latest job.'); setBusy(false); return; }
          setJobs(current => current.map(row => row.id === job.id ? body.job! : row));
          setEvents(current => [eventRow, ...current]);
        } catch {
          await queue(); setJobs(current => current.map(row => row.id === job.id ? nextJob : row)); setEvents(current => [eventRow, ...current]);
          window.dispatchEvent(new Event('bw-outbox-pending'));
          setMessage('Connection was interrupted. The change is saved on this device and will sync when online.'); setBusy(false); return;
        }
      } else {
        await queue(); setJobs(current => current.map(row => row.id === job.id ? nextJob : row)); setEvents(current => [eventRow, ...current]);
        window.dispatchEvent(new Event('bw-outbox-pending'));
        setMessage('Change saved on this device. It will sync when online.'); setBusy(false); return;
      }
      setMessage('Service job updated.');
    } catch {
      setMessage('The update could not be saved locally. Keep this page open and retry when storage is available.');
    } finally { setBusy(false); }
  }

  return <>
    <div className="service-status-bar"><span className={online ? 'online-dot' : 'offline-dot'} />{online ? 'Online · updates sync automatically' : 'Offline · jobs and status changes queue on this device'}</div>
    {message && <p className="form-message" role="status">{message}</p>}
    <section className="form-panel">
      <div className="form-panel-head"><div><h3>Schedule a service job</h3><p>Choose a saved customer site or enter a one-time location snapshot.</p></div><Link className="outline-button" href="/dashboard/customers">Customer directory</Link></div>
      <form className="service-create-form" onSubmit={saveCreate}>
        <label>Customer<select name="customerId" required value={selectedCustomerId} onChange={event => { const next = event.target.value; setSelectedCustomerId(next); if (selectedLocation && selectedLocation.customerId !== next) { setSelectedLocationId(''); setLocationName(''); setLocationAddress(''); } }}><option value="" disabled>Select a customer</option>{customers.map(customer => <option key={customer.id} value={customer.id}>{customer.name}{customer.phone ? ` · ${customer.phone}` : ''}</option>)}</select></label>
        {locations.length > 0 && <label>Saved customer site<select name="serviceLocationId" value={selectedLocationId} onChange={event => { const id = event.target.value; const site = locations.find(location => location.id === id); setSelectedLocationId(id); if (site) { setSelectedCustomerId(site.customerId); setLocationName(site.name); setLocationAddress(site.address); } else if (selectedLocation) { setLocationName(''); setLocationAddress(''); } }}><option value="">Enter site details manually</option>{locations.filter(location => !selectedCustomerId || location.customerId === selectedCustomerId).map(location => <option key={location.id} value={location.id}>{location.customerName} · {location.name}</option>)}</select></label>}
        <label>Service location<input name="serviceLocationName" required minLength={2} maxLength={100} placeholder="Lobby aquarium" value={selectedLocation?.name ?? locationName} readOnly={Boolean(selectedLocation)} onChange={event => setLocationName(event.target.value)}/></label>
        <label className="service-wide">Service address<textarea name="serviceAddress" required minLength={4} maxLength={500} placeholder="Street, city, access notes" value={selectedLocation?.address ?? locationAddress} readOnly={Boolean(selectedLocation)} onChange={event => setLocationAddress(event.target.value)}/></label>
        <label>Service type<input name="serviceType" required minLength={2} maxLength={80} placeholder="Maintenance, installation, repair"/></label>
        <label>Scheduled visit<input name="scheduledAt" type="datetime-local"/></label>
        {canAssign && <label>Assigned technician<select name="assignedTechnicianId" defaultValue=""><option value="">Unassigned</option>{technicians.map(person => <option key={person.id} value={person.id}>{person.name}</option>)}</select></label>}
        {!canAssign && <input type="hidden" name="assignedTechnicianId" value={userId}/>}
        <label className="service-wide">Job description<textarea name="description" maxLength={1200} placeholder="Work requested and relevant access details"/></label>
        <label className="service-wide">Checklist <small>One task per line, up to 20 items.</small><textarea name="checklist" maxLength={2400} placeholder={'Inspect filter\nTest water flow\nCheck livestock health'}/></label>
        <button className="primary-button" disabled={busy || !customers.length}>{busy ? 'Saving…' : 'Create service job'}</button>
        {!customers.length && <p className="table-empty">Add a customer in the shared directory before creating a service job.</p>}
      </form>
    </section>

    <section className="service-job-list">
      <header><div><h2>Scheduled work</h2><p>{jobs.length} recent service job{jobs.length === 1 ? '' : 's'}</p></div><span>Changes keep a local audit trail</span></header>
      {!jobs.length && <p className="table-empty service-empty">No service jobs yet. Schedule the first visit above.</p>}
      {jobs.map(job => {
        const jobEvents = eventsByJob.get(job.id) || [];
        const terminal = job.status === 'completed' || job.status === 'cancelled';
        return <article className="service-job-card" id={job.id} key={job.id}>
          <header className="service-job-head"><div><span className="service-job-number">{job.jobNumber}</span><h3>{job.customerName}</h3><p>{job.serviceLocationName} · {job.serviceType}</p></div><span className={`service-job-status status-${job.status}`}>{titles[job.status]}</span></header>
          <div className="service-job-meta"><span><b>When</b>{job.scheduledAt ? localTime(job.scheduledAt) : 'Not scheduled'}</span><span><b>Technician</b>{job.assignedTechnicianName || 'Unassigned'}</span><span><b>Contact</b>{job.customerPhone || '—'}</span></div>
          <p className="service-job-address">{job.serviceAddress}</p>
          {job.description && <p className="service-job-description">{job.description}</p>}
          {!terminal ? <form className="service-update-form" key={`${job.id}-${job.revision}`} onSubmit={event => void saveUpdate(job, event)}>
            <label>Status<select name="status" defaultValue={job.status}>{[job.status, ...transitions[job.status]].map(status => <option key={status} value={status}>{titles[status]}</option>)}</select></label>
            <label>Visit time<input name="scheduledAt" type="datetime-local" defaultValue={colomboInput(job.scheduledAt)}/></label>
            {canAssign && <label>Technician<select name="assignedTechnicianId" defaultValue={job.assignedTechnicianId || ''}><option value="">Unassigned</option>{technicians.map(person => <option key={person.id} value={person.id}>{person.name}</option>)}</select></label>}
            {!canAssign && <span className="service-assignment-readonly">Assigned to {job.assignedTechnicianName || 'unassigned'}</span>}
            {job.checklist.length > 0 && <fieldset className="service-checklist"><legend>Visit checklist</legend>{job.checklist.map(item => <label key={item.id}><input type="checkbox" name="completedChecklistIds" value={item.id} defaultChecked={item.completed}/><span>{item.label}</span></label>)}</fieldset>}
            <label className="service-note-field">Technician note<textarea name="note" maxLength={500} placeholder="Add a brief work note"/></label>
            {job.status !== 'completed' && <label>Customer acknowledgement name <small>Recorded when completing this job.</small><input name="customerAcknowledgementName" minLength={2} maxLength={120} placeholder="Typed name, if provided"/></label>}
            <button className="primary-button" disabled={busy}>{busy ? 'Saving…' : 'Save job update'}</button>
          </form> : <p className="service-job-terminal">{job.customerAcknowledgementName ? `Acknowledged by ${job.customerAcknowledgementName}` : 'This job is closed.'}</p>}
          <details className="service-history"><summary>Job history · {jobEvents.length} event{jobEvents.length === 1 ? '' : 's'}</summary>{jobEvents.length ? <ol>{jobEvents.map(item => <li key={item.id}><b>{item.summary}</b><small>{localTime(item.occurredAt)} · {item.actorName}</small>{item.note && <p>{item.note}</p>}</li>)}</ol> : <p>No additional history events.</p>}</details>
        </article>;
      })}
    </section>
  </>;
}
