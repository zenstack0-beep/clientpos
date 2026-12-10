import { createHash } from 'node:crypto';
import type { Decimal128 } from 'mongodb';
import type { ClientSession, Db } from 'mongodb';
import { hasPermission } from '@/lib/auth/permissions';
import type { ServiceJobCommand, ServiceJobCreate, ServiceJobStatus, ServiceJobUpdate } from '@/lib/validation/service';

type Actor = { id: string; name: string; role: string };
export type ServiceJobRecord = {
  id: string; jobNumber: string; divisionId: 'aquarium-service'; customerId: string; customerName: string; customerPhone: string;
  serviceLocationId?: string; serviceLocationName: string; serviceAddress: string; serviceType: string; scheduledAt?: Date | null;
  assignedTechnicianId?: string | null; assignedTechnicianName?: string | null; description: string;
  checklist: Array<{ id: string; label: string; completed: boolean; completedAt: Date | null; completedByUserId: string | null }>;
  status: ServiceJobStatus; latestNote?: string; latestNoteAt?: Date; customerAcknowledgement?: { name: string; acknowledgedAt: Date; recordedByUserId: string };
  materialCostTotal?: Decimal128;
  originMode: 'online' | 'offline'; createdByUserId: string; payloadHash: string; revision: number; createdAt: Date; updatedAt: Date;
};

const transitions: Record<ServiceJobStatus, readonly ServiceJobStatus[]> = {
  pending: ['scheduled', 'assigned', 'in_progress', 'cancelled'],
  scheduled: ['pending', 'assigned', 'in_progress', 'cancelled'],
  assigned: ['scheduled', 'in_progress', 'cancelled'],
  in_progress: ['scheduled', 'completed', 'cancelled'],
  completed: [],
  cancelled: []
};

function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
  if (value && typeof value === 'object') return `{${Object.entries(value).sort(([a], [b]) => a.localeCompare(b)).map(([key, child]) => `${JSON.stringify(key)}:${canonical(child)}`).join(',')}}`;
  return JSON.stringify(value) ?? 'null';
}

function payloadHash(value: unknown) {
  return createHash('sha256').update(canonical(value)).digest('hex');
}

function jobNumber(jobId: string) {
  return `SJ-${jobId.replaceAll('-', '').slice(0, 16).toUpperCase()}`;
}

async function assignedUser(database: Db, session: ClientSession, userId: string | null | undefined) {
  if (!userId) return null;
  const user = await database.collection<{ id: string; name: string; role: string; active: boolean }>('users')
    .findOne({ id: userId, active: true }, { session, projection: { _id: 0, id: 1, name: 1, role: 1, active: 1 } });
  if (!user || !hasPermission(user.role, 'service.manage')) throw new Error('SERVICE_TECHNICIAN_UNAVAILABLE');
  return user;
}

function canEdit(actor: Actor, job: ServiceJobRecord) {
  if (actor.role === 'service_technician' && job.assignedTechnicianId !== actor.id) throw new Error('SERVICE_JOB_UNAVAILABLE');
}

async function createJob(database: Db, session: ClientSession, actor: Actor, command: ServiceJobCreate) {
  const jobs = database.collection<ServiceJobRecord>('service_jobs');
  const events = database.collection('service_job_events');
  const digest = payloadHash(command);
  const existing = await jobs.findOne({ id: command.jobId, divisionId: command.divisionId }, { session });
  if (existing) {
    if (existing.createdByUserId !== actor.id || existing.payloadHash !== digest) throw new Error('SERVICE_JOB_ID_CONFLICT');
    return { job: existing, duplicate: true };
  }

  const customer = await database.collection<{ id: string; name: string; phone?: string; active: boolean }>('customers')
    .findOne({ id: command.customerId, active: true }, { session, projection: { _id: 0, id: 1, name: 1, phone: 1, active: 1 } });
  if (!customer) throw new Error('SERVICE_CUSTOMER_UNAVAILABLE');
  const location = command.serviceLocationId ? await database.collection<{ id: string; customerId: string; name: string; address: string; active: boolean }>('service_locations')
    .findOne({ id: command.serviceLocationId, customerId: customer.id, active: true }, { session, projection: { _id: 0, id: 1, customerId: 1, name: 1, address: 1, active: 1 } }) : null;
  if (command.serviceLocationId && !location) throw new Error('SERVICE_LOCATION_UNAVAILABLE');
  const technician = await assignedUser(database, session, command.assignedTechnicianId);
  if (actor.role === 'service_technician' && command.assignedTechnicianId !== actor.id) throw new Error('SERVICE_ASSIGNMENT_FORBIDDEN');

  const now = new Date();
  const occurredAt = command.occurredAt ? new Date(command.occurredAt) : now;
  const status: ServiceJobStatus = technician ? 'assigned' : command.scheduledAt ? 'scheduled' : 'pending';
  const job: ServiceJobRecord = {
    id: command.jobId, jobNumber: jobNumber(command.jobId), divisionId: command.divisionId,
    customerId: customer.id, customerName: customer.name, customerPhone: customer.phone || '',
    ...(location ? { serviceLocationId: location.id } : {}),
    serviceLocationName: location?.name || command.serviceLocationName, serviceAddress: location?.address || command.serviceAddress, serviceType: command.serviceType,
    ...(command.scheduledAt ? { scheduledAt: new Date(command.scheduledAt) } : {}),
    ...(technician ? { assignedTechnicianId: technician.id, assignedTechnicianName: technician.name } : {}),
    description: command.description,
    checklist: command.checklist.map(item => ({ ...item, completed: false, completedAt: null, completedByUserId: null })),
    status, originMode: command.originMode, createdByUserId: actor.id, payloadHash: digest, revision: 1, createdAt: now, updatedAt: now
  };
  await jobs.insertOne(job, { session });
  await events.insertOne({
    id: command.eventId, jobId: job.id, divisionId: job.divisionId, eventType: 'created', actorId: actor.id, actorName: actor.name, createdByUserId: actor.id,
    assignedTechnicianId: job.assignedTechnicianId || null, status: job.status, changedFields: ['created'], summary: 'Service job created',
    originMode: command.originMode, payloadHash: digest, occurredAt, createdAt: now
  }, { session });
  return { job, duplicate: false };
}

async function updateJob(database: Db, session: ClientSession, actor: Actor, command: ServiceJobUpdate) {
  const jobs = database.collection<ServiceJobRecord>('service_jobs');
  const events = database.collection<{
    id: string; jobId: string; divisionId: string; eventType: string; actorId: string; actorName: string; createdByUserId: string;
    assignedTechnicianId: string | null; revokedTechnicianId?: string; status: ServiceJobStatus; changedFields: string[]; summary: string;
    note?: string; originMode: string; payloadHash: string; occurredAt: Date; createdAt: Date;
  }>('service_job_events');
  const digest = payloadHash(command);
  const previousEvent = await events.findOne({ id: command.eventId }, { session });
  if (previousEvent) {
    if (previousEvent.createdByUserId !== actor.id || previousEvent.payloadHash !== digest) throw new Error('SERVICE_JOB_EVENT_CONFLICT');
    const current = await jobs.findOne({ id: command.jobId, divisionId: command.divisionId }, { session });
    if (!current) throw new Error('SERVICE_JOB_UNAVAILABLE');
    canEdit(actor, current);
    return { job: current, duplicate: true };
  }

  const job = await jobs.findOne({ id: command.jobId, divisionId: command.divisionId }, { session });
  if (!job) throw new Error('SERVICE_JOB_UNAVAILABLE');
  canEdit(actor, job);
  if (job.revision !== command.expectedRevision) throw new Error('SERVICE_JOB_CHANGED');

  const nextStatus = command.status || job.status;
  if (nextStatus !== job.status && !transitions[job.status].includes(nextStatus)) throw new Error('SERVICE_JOB_TRANSITION_INVALID');
  if (job.status === 'completed' || job.status === 'cancelled') throw new Error('SERVICE_JOB_TERMINAL');
  const nextScheduledAt = command.scheduledAt === undefined ? (job.scheduledAt || null) : command.scheduledAt ? new Date(command.scheduledAt) : null;
  if (nextStatus === 'scheduled' && !nextScheduledAt) throw new Error('SERVICE_JOB_SCHEDULE_REQUIRED');

  let nextTechnicianId = job.assignedTechnicianId || null;
  let nextTechnicianName = job.assignedTechnicianName || null;
  if (command.assignedTechnicianId !== undefined) {
    if (actor.role === 'service_technician' && command.assignedTechnicianId !== actor.id) throw new Error('SERVICE_ASSIGNMENT_FORBIDDEN');
    const technician = await assignedUser(database, session, command.assignedTechnicianId);
    nextTechnicianId = technician?.id || null;
    nextTechnicianName = technician?.name || null;
  }
  if (nextStatus === 'assigned' && !nextTechnicianId) throw new Error('SERVICE_JOB_TECHNICIAN_REQUIRED');

  let nextChecklist = job.checklist;
  if (command.completedChecklistIds) {
    const known = new Set(job.checklist.map(item => item.id));
    if (command.completedChecklistIds.some(id => !known.has(id))) throw new Error('SERVICE_CHECKLIST_ITEM_UNAVAILABLE');
    const completed = new Set(command.completedChecklistIds);
    const now = new Date();
    const candidate = job.checklist.map(item => ({
      ...item,
      completed: completed.has(item.id),
      completedAt: completed.has(item.id) ? (item.completed ? item.completedAt : now) : null,
      completedByUserId: completed.has(item.id) ? (item.completed ? item.completedByUserId : actor.id) : null
    }));
    if (candidate.some((item, index) => item.completed !== job.checklist[index]?.completed)) nextChecklist = candidate;
  }
  if (nextStatus === 'completed' && nextChecklist.some(item => !item.completed)) throw new Error('SERVICE_JOB_CHECKLIST_INCOMPLETE');

  const changedFields: string[] = [];
  const set: Record<string, unknown> = { updatedAt: new Date() };
  if (nextStatus !== job.status) { set.status = nextStatus; changedFields.push('status'); }
  if (command.scheduledAt !== undefined) {
    if ((job.scheduledAt?.getTime() || null) !== (nextScheduledAt?.getTime() || null)) { set.scheduledAt = nextScheduledAt; changedFields.push('schedule'); }
  }
  if (command.assignedTechnicianId !== undefined && nextTechnicianId !== (job.assignedTechnicianId || null)) {
    set.assignedTechnicianId = nextTechnicianId;
    set.assignedTechnicianName = nextTechnicianName;
    changedFields.push('assignment');
  }
  if (nextChecklist !== job.checklist) { set.checklist = nextChecklist; changedFields.push('checklist'); }
  if (command.note) { set.latestNote = command.note; set.latestNoteAt = new Date(); changedFields.push('note'); }
  if (command.customerAcknowledgementName) {
    set.customerAcknowledgement = { name: command.customerAcknowledgementName, acknowledgedAt: new Date(), recordedByUserId: actor.id };
    changedFields.push('customer-acknowledgement');
  }
  if (!changedFields.length) throw new Error('SERVICE_JOB_NO_CHANGE');

  const result = await jobs.updateOne({ id: job.id, divisionId: job.divisionId, revision: command.expectedRevision }, { $set: set, $inc: { revision: 1 } }, { session });
  if (result.matchedCount !== 1) throw new Error('SERVICE_JOB_CHANGED');
  const current = await jobs.findOne({ id: job.id, divisionId: job.divisionId }, { session });
  if (!current) throw new Error('SERVICE_JOB_UNAVAILABLE');
  const occurredAt = command.occurredAt ? new Date(command.occurredAt) : new Date();
  const eventType = changedFields.includes('status') ? 'status_changed' : changedFields.includes('schedule') ? 'rescheduled' : changedFields.includes('assignment') ? 'assigned' : 'updated';
  const summary = changedFields.map(field => field === 'status' ? `Status: ${job.status} → ${nextStatus}` : field === 'schedule' ? 'Schedule changed' : field === 'assignment' ? 'Technician assignment changed' : field === 'checklist' ? 'Checklist updated' : field === 'note' ? 'Technician note added' : 'Customer acknowledgement recorded').join(' · ');
  const revokedTechnicianId = changedFields.includes('assignment') && job.assignedTechnicianId && job.assignedTechnicianId !== nextTechnicianId ? job.assignedTechnicianId : undefined;
  await events.insertOne({
    id: command.eventId, jobId: job.id, divisionId: job.divisionId, eventType, actorId: actor.id, actorName: actor.name, createdByUserId: actor.id,
    assignedTechnicianId: current.assignedTechnicianId || null, ...(revokedTechnicianId ? { revokedTechnicianId } : {}), status: current.status, changedFields, summary,
    ...(command.note ? { note: command.note } : {}), originMode: command.originMode, payloadHash: digest, occurredAt, createdAt: new Date()
  }, { session });
  return { job: current, duplicate: false };
}

export async function applyServiceJobCommand(database: Db, session: ClientSession, actor: Actor, command: ServiceJobCommand) {
  if (!hasPermission(actor.role, 'service.manage')) throw new Error('SERVICE_NOT_AUTHORIZED');
  const division = await database.collection('divisions').findOne({ id: 'aquarium-service', active: true }, { session, projection: { _id: 0, id: 1 } });
  if (!division) throw new Error('SERVICE_DIVISION_UNAVAILABLE');
  if (command.action === 'create') return createJob(database, session, actor, command);
  return updateJob(database, session, actor, command);
}
