'use client';

import { saveServiceJobWithRecovery } from '@/modules/service/job-save-recovery';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import Decimal from 'decimal.js';
import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { commitOfflineOperation } from '@/lib/offline/outbox';
import { getLocalDatabase, prepareUserSync } from '@/lib/offline/database';
import { decryptPayload } from '@/lib/offline/crypto';
import { syncPendingOperations } from '@/lib/offline/sync-client';
import { serviceJobCreateSchema, serviceJobUpdateSchema, type ServiceJobStatus } from '@/lib/validation/service';
import { serviceWorklistPageSize } from '@/lib/service/worklist';
import { serviceMaterialIssueSchema, serviceMaterialUsageLabels, serviceMaterialUsageSchema, type ServiceMaterialUsage } from '@/lib/validation/service-materials';
import { VisitFishPanel } from './visit-fish-panel';
import { ServiceInvoicePanel } from './service-invoice-panel';

export type ServiceJobRow = {
  id: string; divisionId: 'aquarium-service'; jobNumber: string; customerId: string; customerName: string; customerPhone: string; serviceLocationName: string; serviceAddress: string;
  serviceLocationId?: string;
  serviceType: string; scheduledAt?: string; assignedTechnicianId?: string; assignedTechnicianName?: string; description: string; materialCostTotal?: string;
  checklist: Array<{ id: string; label: string; completed: boolean }>; status: ServiceJobStatus; latestNote?: string;
  customerAcknowledgementName?: string; customerAcknowledgedAt?: string; revision: number; createdAt: string; updatedAt: string;
};
export type ServiceEventRow = { id: string; jobId: string; divisionId: 'aquarium-service'; eventType: string; actorName: string; status: string; summary: string; note?: string; occurredAt: string };
export type ServiceMaterialRow = { id: string; jobId: string; jobNumber: string; productId: string; productName: string; sku: string; unitId: string; unitName: string; quantity: string; status: string; occurredAt: string; totalCost?: string; usageKind?: ServiceMaterialUsage };
export type ServiceMaterialProduct = { id: string; name: string; sku: string; unitId: string; unitName: string; precision: number; available: string };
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

export function ServiceWorkspace({ initialJobs, initialEvents, initialMaterials, materialProducts, customers, technicians, locations, userId, userName, role, canViewCosts, serverPaged = false, jobCount, focusedJobId, paginationControls }: {
  initialJobs: ServiceJobRow[]; initialEvents: ServiceEventRow[]; initialMaterials: ServiceMaterialRow[]; materialProducts: ServiceMaterialProduct[];
  customers: CustomerOption[]; technicians: TechnicianOption[]; locations: ServiceLocationOption[];
  userId: string; userName: string; role: string; canViewCosts: boolean;
  serverPaged?: boolean; jobCount?: number; focusedJobId?: string; paginationControls?: ReactNode;
}) {
  const router = useRouter();
  const [jobs, setJobs] = useState(initialJobs);
  const [localPage, setLocalPage] = useState(1);
  const [localSearch, setLocalSearch] = useState('');
  const localResults = useMemo(() => {
    if (serverPaged || !localSearch.trim()) return jobs;
    const needle = localSearch.trim().toLowerCase();
    return jobs.filter(job => [job.jobNumber, job.customerName, job.serviceLocationName, job.assignedTechnicianName, job.serviceType]
      .some(value => value?.toLowerCase().includes(needle)));
  }, [jobs, localSearch, serverPaged]);
  const localPageCount = Math.max(1, Math.ceil(localResults.length / serviceWorklistPageSize));
  const currentPage = Math.min(localPage, localPageCount);
  const visibleJobs = serverPaged ? jobs : localResults.slice((currentPage - 1) * serviceWorklistPageSize, currentPage * serviceWorklistPageSize);
  const totalJobs = jobCount ?? localResults.length;
  const [events, setEvents] = useState(initialEvents);
  const [materials, setMaterials] = useState(initialMaterials);
  const [availableProducts, setAvailableProducts] = useState(materialProducts);
  const [online, setOnline] = useState(true);
  const [busy, setBusy] = useState(false);
  const jobWriteInFlight = useRef(false);
  const pendingJobCommand = useRef<{ fingerprint: string; command: ReturnType<typeof serviceJobCreateSchema.parse> | ReturnType<typeof serviceJobUpdateSchema.parse> } | null>(null);
  function retainCommand<T extends NonNullable<typeof pendingJobCommand.current>['command']>(fingerprint: string, command: T): T {
    const previous = pendingJobCommand.current;
    if (previous?.fingerprint === fingerprint && previous.command.action === command.action) return previous.command as T;
    pendingJobCommand.current = { fingerprint, command };
    return command;
  }
  const finishJobWrite = () => { jobWriteInFlight.current = false; setBusy(false); };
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
  const materialsByJob = useMemo(() => {
    const map = new Map<string, ServiceMaterialRow[]>();
    for (const issue of materials) map.set(issue.jobId, [...(map.get(issue.jobId) || []), issue]);
    return map;
  }, [materials]);

  const refreshLocalMaterials = useCallback(async () => {
    try {
      await prepareUserSync(userId, role);
      const local = await getLocalDatabase().scopedEntities.where('[userId+collection]').equals([userId, 'service_material_issues']).toArray();
      const combined = new Map(initialMaterials.map(issue => [issue.id, issue]));
      const visibleJobIds = new Set(jobs.map(job => job.id));
      for (const entity of local) {
        const row = await decryptPayload<Partial<ServiceMaterialRow> & { syncState?: string }>(entity.encryptedData);
        if (typeof row.id !== 'string' || typeof row.jobId !== 'string' || !visibleJobIds.has(row.jobId) || combined.has(row.id)) continue;
        combined.set(row.id, {
          id: row.id, jobId: row.jobId || '', jobNumber: row.jobNumber || '', productId: row.productId || '',
          productName: row.productName || '', sku: row.sku || '', unitId: row.unitId || '', unitName: row.unitName || '',
          quantity: row.quantity || '', usageKind: serviceMaterialUsageSchema.safeParse(row.usageKind).data, status: row.syncState === 'synchronized' ? 'posted' : row.status || 'pending-sync',
          occurredAt: row.occurredAt || '', ...(typeof row.totalCost === 'string' ? { totalCost: row.totalCost } : {})
        });
      }
      setMaterials([...combined.values()].sort((a, b) => b.occurredAt.localeCompare(a.occurredAt)));
    } catch { setMaterials(initialMaterials); }
  }, [initialMaterials, jobs, userId, role]);

  useEffect(() => {
    const timer = window.setTimeout(() => void refreshLocalMaterials(), 0);
    window.addEventListener('bw-local-data-updated', refreshLocalMaterials);
    return () => { window.clearTimeout(timer); window.removeEventListener('bw-local-data-updated', refreshLocalMaterials); };
  }, [refreshLocalMaterials]);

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
    if (busy || jobWriteInFlight.current) return;
    jobWriteInFlight.current = true; setBusy(true); setMessage('');
    const form = event.currentTarget;
    const data = new FormData(form);
    const proposedJobId = crypto.randomUUID();
    const proposedEventId = crypto.randomUUID();
    const scheduledAt = colomboIso(String(data.get('scheduledAt') || ''));
    const assignedTechnicianId = String(data.get('assignedTechnicianId') || '') || undefined;
    const checklist = String(data.get('checklist') || '').split('\n').map(label => label.trim()).filter(Boolean).slice(0, 20).map(label => ({ id: crypto.randomUUID(), label }));
    const parsed = serviceJobCreateSchema.safeParse({
      action: 'create', jobId: proposedJobId, eventId: proposedEventId, divisionId: 'aquarium-service', customerId: String(data.get('customerId') || ''),
      ...(String(data.get('serviceLocationId') || '') ? { serviceLocationId: String(data.get('serviceLocationId')) } : {}),
      serviceLocationName: String(data.get('serviceLocationName') || ''), serviceAddress: String(data.get('serviceAddress') || ''),
      serviceType: String(data.get('serviceType') || ''), ...(scheduledAt ? { scheduledAt } : {}), ...(assignedTechnicianId ? { assignedTechnicianId } : {}),
      description: String(data.get('description') || ''), checklist, occurredAt: new Date().toISOString(), originMode: online ? 'online' : 'offline'
    });
    if (!parsed.success) { setMessage('Check the customer, location, and service details.'); finishJobWrite(); return; }
    const command = retainCommand(JSON.stringify(['create', Array.from(data.entries())]), parsed.data);
    const { jobId, eventId } = command;
    const customer = customers.find(row => row.id === command.customerId);
    if (!customer) { setMessage('Choose a customer from the shared customer directory.'); finishJobWrite(); return; }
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
      operation: { operationId: eventId, createdByUserId: userId, schemaVersion: 1, kind: 'service.job', divisionId: 'aquarium-service', payload: { recordId: jobId, record: command } },
      projections: [
        { collection: 'service_jobs', id: jobId, divisionId: 'aquarium-service', data: optimistic as unknown as Record<string, unknown>, serverRevision: 0, updatedAt: Date.now() },
        ...(role === 'service_technician' ? [] : [{ collection: 'service_job_events', id: eventId, divisionId: 'aquarium-service', data: createdEvent as unknown as Record<string, unknown>, serverRevision: 0, updatedAt: Date.now() }])
      ]
    });
    try {
      const outcome = online ? await saveServiceJobWithRecovery<ServiceJobRow>(
        () => fetch('/api/service/jobs', { method: 'POST', headers: { 'Content-Type': 'application/json' }, credentials: 'same-origin', body: JSON.stringify(command) }),
        queue, jobId
      ) : (await queue(), { state: 'pending' as const });
      if (outcome.state === 'rejected') {
        pendingJobCommand.current = null;
        setMessage(outcome.error || 'The job was not saved. Review the form and retry.');
        return;
      }
      const saved = outcome.state === 'saved' ? outcome.job : optimistic;
      setJobs(current => [saved, ...current.filter(row => row.id !== saved.id)]);
      setEvents(current => [createdEvent, ...current.filter(row => row.id !== eventId)]);
      if (outcome.state === 'pending') window.dispatchEvent(new Event('bw-outbox-pending'));
      setMessage(outcome.state === 'saved' ? 'Service job saved.' : 'Job saved on this device. It will sync with the same reference, so do not submit it again.');
      pendingJobCommand.current = null;
      resetCreateForm(form);
    } catch {
      setMessage('Could not confirm or queue this job. Keep this page open and retry without changing the fields.');
    } finally { finishJobWrite(); }
  }

  async function saveUpdate(job: ServiceJobRow, data: FormData, startOnly = false) {
    if (busy || jobWriteInFlight.current) return false;
    jobWriteInFlight.current = true; setBusy(true); setMessage('');
    const proposedEventId = crypto.randomUUID();
    const status = String(data.get('status') || job.status) as ServiceJobStatus;
    const scheduledAt = startOnly ? job.scheduledAt ?? null : colomboIso(String(data.get('scheduledAt') || ''));
    const completedChecklistIds = data.getAll('completedChecklistIds').map(String);
    if (status === 'completed' && job.checklist.some(item => !completedChecklistIds.includes(item.id))) {
      setMessage('Complete every Visit checklist item before closing this job.');
      finishJobWrite();
      return;
    }
    const note = String(data.get('note') || '').trim();
    const acknowledgement = String(data.get('customerAcknowledgementName') || '').trim();
    const patch: Record<string, unknown> = {
      action: 'update', jobId: job.id, eventId: proposedEventId, divisionId: 'aquarium-service', expectedRevision: job.revision,
      status, scheduledAt, completedChecklistIds,
      ...(canAssign && data.has('assignedTechnicianId') && (String(data.get('assignedTechnicianId') || '') || null) !== (job.assignedTechnicianId || null)
        ? { assignedTechnicianId: String(data.get('assignedTechnicianId') || '') || null } : {}),
      ...(note ? { note } : {}), ...(status === 'completed' && acknowledgement ? { customerAcknowledgementName: acknowledgement } : {}),
      occurredAt: new Date().toISOString(), originMode: online ? 'online' : 'offline'
    };
    const parsed = serviceJobUpdateSchema.safeParse(patch);
    if (!parsed.success) { setMessage('Check the status change, cancellation reason, and completed checklist.'); finishJobWrite(); return; }
    const command = retainCommand(JSON.stringify(['update', job.id, job.revision, startOnly, Array.from(data.entries())]), parsed.data);
    const eventId = command.eventId;
    const technician = technicians.find(row => row.id === command.assignedTechnicianId);
    const checklist = job.checklist.map(item => ({ ...item, completed: command.completedChecklistIds?.includes(item.id) || false }));
    const now = new Date().toISOString();
    const nextJob: ServiceJobRow = {
      ...job, status: command.status || job.status, scheduledAt: command.scheduledAt || undefined,
      ...(command.assignedTechnicianId !== undefined ? { assignedTechnicianId: technician?.id, assignedTechnicianName: technician?.name } : {}),
      checklist, ...(command.note ? { latestNote: command.note } : {}),
      ...(command.customerAcknowledgementName ? { customerAcknowledgementName: command.customerAcknowledgementName, customerAcknowledgedAt: now } : {}),
      revision: job.revision + 1, updatedAt: now
    };
    const summary = command.status && command.status !== job.status ? `Status changed: ${titles[job.status]} → ${titles[command.status]}` : command.note ? 'Technician note added' : 'Service job updated';
    const eventRow = optimisticEvent(eventId, job.id, 'updated', nextJob.status, summary, command.note);
    const queue = async () => commitOfflineOperation({
      operation: { operationId: eventId, createdByUserId: userId, schemaVersion: 1, kind: 'service.job', divisionId: 'aquarium-service', payload: { recordId: job.id, record: command } },
      projections: [
        { collection: 'service_jobs', id: job.id, divisionId: 'aquarium-service', data: nextJob as unknown as Record<string, unknown>, serverRevision: job.revision, updatedAt: Date.now() },
        ...(role === 'service_technician' ? [] : [{ collection: 'service_job_events', id: eventId, divisionId: 'aquarium-service', data: eventRow as unknown as Record<string, unknown>, serverRevision: 0, updatedAt: Date.now() }])
      ]
    });
    try {
      const outcome = online ? await saveServiceJobWithRecovery<ServiceJobRow>(
        () => fetch(`/api/service/jobs/${job.id}`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, credentials: 'same-origin', body: JSON.stringify(command) }), queue, job.id
      ) : (await queue(), { state: 'pending' as const });
      if (outcome.state === 'rejected') {
        pendingJobCommand.current = null;
        setMessage(outcome.error || 'The job update was not saved. Reload and review the latest job.');
        return;
      }
      const saved = outcome.state === 'saved' ? outcome.job : nextJob;
      setJobs(current => current.map(row => row.id === job.id ? saved : row));
      setEvents(current => [eventRow, ...current.filter(row => row.id !== eventId)]);
      if (outcome.state === 'pending') window.dispatchEvent(new Event('bw-outbox-pending'));
      setMessage(outcome.state === 'pending' ? 'Change saved on this device. It will sync with the same reference, so do not submit it again.' : status === 'completed' ? 'Service job closed.' : 'Service job updated.');
      pendingJobCommand.current = null;
      return outcome.state === 'saved';
    } catch {
      setMessage('Could not confirm or queue this change. Keep this page open and retry without changing the fields.');
    } finally { finishJobWrite(); }
  }

  async function startFishVisit(job: ServiceJobRow) {
    if (!online || !transitions[job.status].includes('in_progress')) return false;
    const data = new FormData();
    data.set('status', 'in_progress');
    for (const item of job.checklist) if (item.completed) data.append('completedChecklistIds', item.id);
    return Boolean(await saveUpdate(job, data, true));
  }

  async function saveMaterial(job: ServiceJobRow, event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    setBusy(true); setMessage('');
    const form = event.currentTarget;
    try {
      const data = new FormData(form);
      const product = availableProducts.find(item => item.id === String(data.get('productId') || ''));
      const amountText = String(data.get('quantity') || '').trim();
      if (!amountText) throw new Error('Enter a quantity.');
      const amount = new Decimal(amountText);
      if (!product || !amount.isFinite() || amount.lte(0) || amount.decimalPlaces() > product.precision) {
        throw new Error('Choose a stocked service product and enter a positive quantity using its unit precision.');
      }
      if (amount.gt(product.available)) throw new Error('The quantity is above the service stock currently shown.');
      const issueId = crypto.randomUUID();
      const parsed = serviceMaterialIssueSchema.safeParse({
        issueId, jobId: job.id, divisionId: 'aquarium-service', productId: product.id,
        quantity: amount.toFixed(product.precision), usageKind: data.get('usageKind'), occurredAt: new Date().toISOString(), originMode: navigator.onLine ? 'online' : 'offline'
      });
      if (!parsed.success) throw new Error('Check the product, quantity, and material use.');
      const command = parsed.data;
      const localIssue: ServiceMaterialRow = {
        id: issueId, jobId: job.id, jobNumber: job.jobNumber, productId: product.id, productName: product.name, sku: product.sku,
        unitId: product.unitId, unitName: product.unitName, quantity: command.quantity, usageKind: command.usageKind, status: 'pending-sync', occurredAt: command.occurredAt || new Date().toISOString()
      };

      const saveOffline = async () => {
        const queuedCommand = serviceMaterialIssueSchema.parse({ ...command, originMode: 'offline' });
        const queuedIssue = { ...localIssue, status: 'pending-sync' };
        await commitOfflineOperation({
          operation: { operationId: issueId, createdByUserId: userId, schemaVersion: 1, kind: 'inventory.consume', divisionId: 'aquarium-service', payload: { recordId: issueId, record: queuedCommand } },
          projections: [{ collection: 'service_material_issues', id: issueId, divisionId: 'aquarium-service', data: queuedIssue as unknown as Record<string, unknown>, serverRevision: 0, updatedAt: 0 }]
        });
        setMaterials(current => [queuedIssue, ...current.filter(row => row.id !== issueId)]);
        setAvailableProducts(current => current.map(item => item.id === product.id ? { ...item, available: new Decimal(item.available).minus(amount).toFixed(item.precision) } : item));
        window.dispatchEvent(new CustomEvent('bw-local-data-updated'));
        window.dispatchEvent(new CustomEvent('bw-outbox-pending'));
        if (navigator.onLine) await syncPendingOperations(userId, role);
        const queued = await getLocalDatabase().outbox.get(issueId);
        if (queued?.status === 'conflict' || queued?.status === 'rejected') setMessage(`Saved on this device; review required before stock changes: ${queued.lastError || 'the server needs more information.'}`);
        else setMessage(queued ? 'Material issue saved locally. The server will recheck available stock before posting it.' : 'Material issue synchronized and posted.');
        form.reset();
        if (!queued) router.refresh();
      };

      if (!navigator.onLine) { await saveOffline(); return; }
      let response: Response;
      try {
        response = await fetch(`/api/service/jobs/${job.id}/materials`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, credentials: 'same-origin', body: JSON.stringify(command) });
      } catch { await saveOffline(); return; }
      const result = await response.json().catch(() => ({})) as { issue?: ServiceMaterialRow; materialCostTotal?: string; error?: string };
      if (!response.ok || !result.issue) {
        if (response.status >= 500) { await saveOffline(); return; }
        throw new Error(result.error || 'Material could not be issued.');
      }
      setMaterials(current => [result.issue!, ...current.filter(row => row.id !== result.issue!.id)]);
      setJobs(current => current.map(row => row.id === job.id && result.materialCostTotal ? { ...row, materialCostTotal: result.materialCostTotal } : row));
      setAvailableProducts(current => current.map(item => item.id === product.id ? { ...item, available: new Decimal(item.available).minus(amount).toFixed(item.precision) } : item));
      setMessage(`${product.name} issued to ${job.jobNumber}. The server recorded the stock movement and job cost.`);
      form.reset();
      router.refresh();
    } catch (cause) {
      setMessage(cause instanceof Error ? cause.message : 'Material could not be issued.');
    } finally { setBusy(false); }
  }

  return <>
    <div className="service-status-bar"><span className={online ? 'online-dot' : 'offline-dot'} />{online ? 'Online · updates sync automatically' : 'Offline · jobs and status changes queue on this device'}</div>
    {message && <p className="form-message" role="status">{message}</p>}
    <details className="form-panel service-schedule"><summary>Schedule a service job</summary>
      <div className="form-panel-head"><p>Choose a saved customer site or enter a one-time location snapshot.</p><Link className="outline-button" href="/dashboard/customers">Customer directory</Link></div>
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
    </details>

    <section className="service-job-list" id="scheduled-work">
      <header><div><h2>Scheduled work</h2><p>{totalJobs} matching job{totalJobs === 1 ? '' : 's'}</p></div><span>Open a job card for visit details</span></header>
      {!serverPaged && <label className="service-local-search">Find cached jobs<input type="search" value={localSearch} maxLength={80} onChange={event => { setLocalSearch(event.target.value); setLocalPage(1); }} placeholder="Job, customer, site or technician"/></label>}
      {serverPaged ? paginationControls : localPageCount > 1 && <nav className="service-local-pages" aria-label="Cached service jobs pages"><button type="button" className="outline-button" disabled={currentPage <= 1} onClick={() => setLocalPage(currentPage - 1)}>Previous</button><span>Page {currentPage} of {localPageCount}</span><button type="button" className="outline-button" disabled={currentPage >= localPageCount} onClick={() => setLocalPage(currentPage + 1)}>Next</button></nav>}
      {!visibleJobs.length && <p className="table-empty service-empty">No matching service jobs. Clear filters or schedule a visit.</p>}
      {visibleJobs.map(job => {
        const jobEvents = eventsByJob.get(job.id) || [];
        const terminal = job.status === 'completed' || job.status === 'cancelled';
        const canChangeAssignment = canAssign && technicians.length > 0;
        return <article className="service-job-card" id={job.id} key={job.id}>
          <header className="service-job-head"><div><span className="service-job-number">{job.jobNumber}</span><h3>{job.customerName}</h3><p>{job.serviceLocationName} · {job.serviceType}</p></div><span className={`service-job-status status-${job.status}`}>{titles[job.status]}</span></header>
          <div className="service-job-meta"><span><b>When</b>{job.scheduledAt ? localTime(job.scheduledAt) : 'Not scheduled'}</span><span><b>Technician</b>{job.assignedTechnicianName || 'Unassigned'}</span><span><b>Contact</b>{job.customerPhone || '—'}</span></div>
          <details className="service-job-details" open={focusedJobId === job.id ? true : undefined}>
          <summary>Visit details and updates</summary>
          <p className="service-job-address">{job.serviceAddress}</p>
          {job.description && <p className="service-job-description">{job.description}</p>}
          <VisitFishPanel jobId={job.id} linkedSite={!!job.serviceLocationId} online={online} inProgress={job.status === 'in_progress'} starting={busy} onStartVisit={transitions[job.status].includes('in_progress') ? () => startFishVisit(job) : undefined}/>
          <section className="service-job-materials" aria-label={`Products used on ${job.jobNumber}`}>
            <header><div><h4>Products used</h4><p>Issues reduce stock at the Aquarium Service inventory location.</p></div>{canViewCosts && <strong>Job materials cost · LKR {job.materialCostTotal || '0.00'}</strong>}</header>
            {(materialsByJob.get(job.id) || []).length ? <ul>{(materialsByJob.get(job.id) || []).map(issue => <li key={issue.id}>
              <span><b>{issue.productName}</b><small>{issue.quantity} {issue.unitName} · {issue.usageKind ? `${serviceMaterialUsageLabels[issue.usageKind]} · ` : ''}{issue.status === 'pending-sync' ? 'Pending sync; stock not posted yet' : localTime(issue.occurredAt)}</small></span>
              {canViewCosts && issue.totalCost && <strong>LKR {issue.totalCost}</strong>}
            </li>)}</ul> : <p className="service-material-empty">No products have been issued to this job.</p>}
            {!terminal && <form className="service-material-form" onSubmit={event => void saveMaterial(job, event)}>
              <label>Service stock product<select name="productId" required defaultValue=""><option value="" disabled>Choose a stocked item</option>{availableProducts.map(item => <option key={item.id} value={item.id}>{item.name} · {item.sku} · {item.available} {item.unitName} available</option>)}</select></label>
              <label>Material use<select name="usageKind" required defaultValue="other">{serviceMaterialUsageSchema.options.map(kind => <option key={kind} value={kind}>{serviceMaterialUsageLabels[kind]}</option>)}</select></label>
              <label>Quantity<input name="quantity" type="number" min="0" step="any" required placeholder="1"/></label>
              <button className="outline-button" disabled={busy || !availableProducts.length}>{busy ? 'Saving…' : 'Record material use'}</button>
              <small>Use this product&apos;s configured quantity precision. The server checks stock and records weighted-average job cost. Offline issues wait for sync and do not reserve shared stock.</small>
            </form>}
          </section>
          {!terminal ? <form className="service-update-form" key={`${job.id}-${job.revision}`} onSubmit={event => { event.preventDefault(); void saveUpdate(job, new FormData(event.currentTarget)); }}>
            {(role === 'owner' || role === 'manager') && <div className="service-note-field">
              <b>Close on behalf of the technician</b>
              <p>{job.status === 'in_progress'
                ? 'Confirm the work is done, tick all Visit checklist items, then select Completed and save. Job history records who saved the change.'
                : 'Select In progress and save first. After the technician confirms the work is done, complete the checklist and save the job as Completed.'}</p>
            </div>}
            <label>Status<select name="status" defaultValue={job.status}>{[job.status, ...transitions[job.status]].map(status => <option key={status} value={status}>{titles[status]}</option>)}</select></label>
            <label>Visit time<input name="scheduledAt" type="datetime-local" defaultValue={colomboInput(job.scheduledAt)}/></label>
            {canChangeAssignment && <label>Technician<select name="assignedTechnicianId" defaultValue={job.assignedTechnicianId || ''}><option value="">Unassigned</option>{job.assignedTechnicianId && !technicians.some(person => person.id === job.assignedTechnicianId) && <option value={job.assignedTechnicianId}>{job.assignedTechnicianName || 'Current technician'}</option>}{technicians.map(person => <option key={person.id} value={person.id}>{person.name}</option>)}</select></label>}
            {!canChangeAssignment && <span className="service-assignment-readonly">Assigned to {job.assignedTechnicianName || 'unassigned'}</span>}
            {job.checklist.length > 0 && <fieldset className="service-checklist"><legend>Visit checklist</legend>{job.checklist.map(item => <label key={item.id}><input type="checkbox" name="completedChecklistIds" value={item.id} defaultChecked={item.completed}/><span>{item.label}</span></label>)}</fieldset>}
            <label className="service-note-field">Technician note<textarea name="note" maxLength={500} placeholder="Add a brief work note"/></label>
            {job.status !== 'completed' && <label>Customer acknowledgement name <small>Recorded when completing this job.</small><input name="customerAcknowledgementName" minLength={2} maxLength={120} placeholder="Typed name, if provided"/></label>}
            <button className="primary-button" disabled={busy}>{busy ? 'Saving…' : 'Save job update'}</button>
          </form> : <p className="service-job-terminal">{job.customerAcknowledgementName ? `Acknowledged by ${job.customerAcknowledgementName}` : 'This job is closed.'}</p>}
          {(role === 'owner' || role === 'manager') && job.status === 'completed' && <ServiceInvoicePanel jobId={job.id} userId={userId} online={online} pendingMaterials={(materialsByJob.get(job.id) || []).some(issue => issue.status !== 'posted')}/>}
          <details className="service-history"><summary>Job history · {jobEvents.length} event{jobEvents.length === 1 ? '' : 's'}</summary>{jobEvents.length ? <ol>{jobEvents.map(item => <li key={item.id}><b>{item.summary}</b><small>{localTime(item.occurredAt)} · {item.actorName}</small>{item.note && <p>{item.note}</p>}</li>)}</ol> : <p>No additional history events.</p>}</details>
          </details>
        </article>;
      })}
    </section>
  </>;
}
