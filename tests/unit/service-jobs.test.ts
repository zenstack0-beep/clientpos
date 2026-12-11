import { describe, expect, it } from 'vitest';
import type { ClientSession, Db } from 'mongodb';
import { serviceJobCreateSchema, serviceJobUpdateSchema } from '@/lib/validation/service';
import { applyServiceJobCommand } from '@/modules/service/jobs';

type CollectionName = 'divisions' | 'customers' | 'users' | 'service_locations' | 'service_jobs' | 'service_job_events';
type State = Record<CollectionName, Array<Record<string, unknown>>>;

function matches(row: Record<string, unknown>, filter: Record<string, unknown>) {
  return Object.entries(filter).every(([key, value]) => {
    if (value && typeof value === 'object' && '$in' in value) return ((value as { $in: unknown[] }).$in).includes(row[key]);
    return row[key] === value;
  });
}

function fakeDatabase(state: State) {
  return {
    collection(name: CollectionName) {
      const rows = state[name];
      return {
        async findOne(filter: Record<string, unknown>) { return rows.find(row => matches(row, filter)) || null; },
        async insertOne(row: Record<string, unknown>) {
          if (rows.some(candidate => candidate.id === row.id)) throw Object.assign(new Error('duplicate key'), { code: 11000 });
          rows.push(row);
          return { insertedId: row.id };
        },
        async updateOne(filter: Record<string, unknown>, update: { $set?: Record<string, unknown>; $inc?: Record<string, number> }) {
          const row = rows.find(candidate => matches(candidate, filter));
          if (!row) return { matchedCount: 0 };
          Object.assign(row, update.$set || {});
          for (const [key, amount] of Object.entries(update.$inc || {})) row[key] = Number(row[key] || 0) + amount;
          return { matchedCount: 1 };
        }
      };
    }
  } as unknown as Db;
}

const jobId = 'f27ea302-4614-40a7-a15b-52a2e690f001';
const createEventId = 'f27ea302-4614-40a7-a15b-52a2e690f002';
const checklistId = 'f27ea302-4614-40a7-a15b-52a2e690f003';
const customerId = 'f27ea302-4614-40a7-a15b-52a2e690f004';
const technicianId = 'f27ea302-4614-40a7-a15b-52a2e690f005';
const otherTechnicianId = 'f27ea302-4614-40a7-a15b-52a2e690f012';
const serviceTechnician = { id: technicianId, name: 'Maya Tech', role: 'service_technician', active: true };
const owner = { id: 'owner-1', name: 'Blue Water Owner', role: 'owner' };

function emptyState(): State {
  return {
    divisions: [{ id: 'aquarium-service', active: true }],
    customers: [{ id: customerId, name: 'Harbour Hotel', phone: '011 555 0101', active: true }],
    users: [serviceTechnician], service_locations: [], service_jobs: [], service_job_events: []
  };
}

function createCommand() {
  return serviceJobCreateSchema.parse({
    action: 'create', jobId, eventId: createEventId, divisionId: 'aquarium-service', customerId,
    serviceLocationName: 'Lobby aquarium', serviceAddress: '1 Ocean Road, Colombo', serviceType: 'Monthly maintenance',
    assignedTechnicianId: technicianId, description: 'Clean filters and inspect fish health',
    checklist: [{ id: checklistId, label: 'Inspect filter and water flow' }], originMode: 'offline'
  });
}

const technician = { id: technicianId, name: 'Maya Tech', role: 'service_technician' };

describe('aquarium service job workflow', () => {
  it('validates bounded job details, division, checklist, and cancellation reason', () => {
    const command = createCommand();
    expect(command.divisionId).toBe('aquarium-service');
    expect(serviceJobCreateSchema.safeParse({ ...command, divisionId: 'fish-farm' }).success).toBe(false);
    expect(serviceJobCreateSchema.safeParse({ ...command, checklist: Array.from({ length: 21 }, (_, index) => ({ id: checklistId, label: `Item ${index}` })) }).success).toBe(false);
    expect(serviceJobUpdateSchema.safeParse({ action: 'update', jobId, eventId: createEventId, divisionId: 'aquarium-service', expectedRevision: 1, status: 'cancelled' }).success).toBe(false);
  });

  it('records the existing Technician note as the cancellation reason once, including an offline replay', async () => {
    const state = emptyState();
    const database = fakeDatabase(state);
    const session = {} as ClientSession;
    await applyServiceJobCommand(database, session, owner, createCommand());
    const command = {
      action: 'update', jobId, eventId: 'f27ea302-4614-40a7-a15b-52a2e690f018',
      divisionId: 'aquarium-service', expectedRevision: 1, status: 'cancelled', originMode: 'offline'
    };
    expect(serviceJobUpdateSchema.safeParse({ ...command, note: '  ' }).success).toBe(false);
    expect(state.service_job_events).toHaveLength(1);
    const cancelled = serviceJobUpdateSchema.parse({ ...command, note: '  Customer rescheduled externally  ' });
    expect(await applyServiceJobCommand(database, session, owner, cancelled)).toMatchObject({
      duplicate: false, job: { status: 'cancelled', revision: 2, latestNote: 'Customer rescheduled externally' }
    });
    expect(await applyServiceJobCommand(database, session, owner, cancelled)).toMatchObject({
      duplicate: true, job: { status: 'cancelled', revision: 2 }
    });
    expect(state.service_job_events).toHaveLength(2);
    expect(state.service_job_events[1]).toMatchObject({
      eventType: 'status_changed', status: 'cancelled', note: 'Customer rescheduled externally'
    });
  });

  it('creates an assigned job using the shared customer record and an immutable creation event', async () => {
    const state = emptyState();
    const database = fakeDatabase(state);
    const command = createCommand();
    const first = await applyServiceJobCommand(database, {} as ClientSession, owner, command);
    const retry = await applyServiceJobCommand(database, {} as ClientSession, owner, command);
    expect(first).toMatchObject({ duplicate: false, job: { jobNumber: `SJ-${jobId.replaceAll('-', '').slice(0, 16).toUpperCase()}`, customerName: 'Harbour Hotel', customerPhone: '011 555 0101', assignedTechnicianName: 'Maya Tech', status: 'assigned', revision: 1 } });
    expect(retry).toMatchObject({ duplicate: true });
    expect(state.service_jobs).toHaveLength(1);
    expect(state.service_job_events).toHaveLength(1);
    expect(state.service_job_events[0]).toMatchObject({ eventType: 'created', createdByUserId: owner.id, assignedTechnicianId: technicianId });
  });

  it('links an active saved customer site and snapshots its authoritative address', async () => {
    const state = emptyState();
    const locationId = 'f27ea302-4614-40a7-a15b-52a2e690f014';
    state.service_locations.push({ id: locationId, customerId, name: 'Aquarium lobby', address: '20 Galle Road, Colombo', active: true });
    const database = fakeDatabase(state);
    const command = serviceJobCreateSchema.parse({ ...createCommand(), serviceLocationId: locationId, serviceLocationName: 'Tampered label', serviceAddress: 'Old address' });
    const result = await applyServiceJobCommand(database, {} as ClientSession, owner, command);
    expect(result).toMatchObject({ job: { serviceLocationId: locationId, serviceLocationName: 'Aquarium lobby', serviceAddress: '20 Galle Road, Colombo' } });

    const mismatch = serviceJobCreateSchema.parse({ ...createCommand(), jobId: 'f27ea302-4614-40a7-a15b-52a2e690f015', eventId: 'f27ea302-4614-40a7-a15b-52a2e690f016', serviceLocationId: 'f27ea302-4614-40a7-a15b-52a2e690f017' });
    await expect(applyServiceJobCommand(database, {} as ClientSession, owner, mismatch)).rejects.toThrow('SERVICE_LOCATION_UNAVAILABLE');
  });

  it('records checklist and notes, requires completion, and rejects stale revisions', async () => {
    const state = emptyState();
    const database = fakeDatabase(state);
    await applyServiceJobCommand(database, {} as ClientSession, owner, createCommand());
    const start = serviceJobUpdateSchema.parse({ action: 'update', jobId, eventId: 'f27ea302-4614-40a7-a15b-52a2e690f006', divisionId: 'aquarium-service', expectedRevision: 1, status: 'in_progress' });
    await applyServiceJobCommand(database, {} as ClientSession, technician, start);
    const incomplete = serviceJobUpdateSchema.parse({ action: 'update', jobId, eventId: 'f27ea302-4614-40a7-a15b-52a2e690f013', divisionId: 'aquarium-service', expectedRevision: 2, status: 'completed' });
    await expect(applyServiceJobCommand(database, {} as ClientSession, technician, incomplete)).rejects.toThrow('SERVICE_JOB_CHECKLIST_INCOMPLETE');
    const progress = serviceJobUpdateSchema.parse({ action: 'update', jobId, eventId: 'f27ea302-4614-40a7-a15b-52a2e690f007', divisionId: 'aquarium-service', expectedRevision: 2, completedChecklistIds: [checklistId], note: 'Water flow restored' });
    await applyServiceJobCommand(database, {} as ClientSession, technician, progress);
    expect(state.service_jobs[0]).toMatchObject({ revision: 3, status: 'in_progress', latestNote: 'Water flow restored', checklist: [{ completed: true, label: 'Inspect filter and water flow' }] });
    expect(await applyServiceJobCommand(database, {} as ClientSession, technician, progress)).toMatchObject({ duplicate: true });
    const complete = serviceJobUpdateSchema.parse({ action: 'update', jobId, eventId: 'f27ea302-4614-40a7-a15b-52a2e690f008', divisionId: 'aquarium-service', expectedRevision: 3, status: 'completed', customerAcknowledgementName: 'Nimal Perera' });
    await applyServiceJobCommand(database, {} as ClientSession, technician, complete);
    expect(state.service_jobs[0]).toMatchObject({ status: 'completed', revision: 4, customerAcknowledgement: { name: 'Nimal Perera', recordedByUserId: technicianId } });
    const changedReplay = serviceJobUpdateSchema.parse({ ...progress, note: 'Different note with the same event ID' });
    await expect(applyServiceJobCommand(database, {} as ClientSession, technician, changedReplay)).rejects.toThrow('SERVICE_JOB_EVENT_CONFLICT');
    const stale = serviceJobUpdateSchema.parse({ action: 'update', jobId, eventId: 'f27ea302-4614-40a7-a15b-52a2e690f009', divisionId: 'aquarium-service', expectedRevision: 3, status: 'completed', customerAcknowledgementName: 'Nimal Perera' });
    await expect(applyServiceJobCommand(database, {} as ClientSession, technician, stale)).rejects.toThrow('SERVICE_JOB_CHANGED');
    expect(state.service_job_events).toHaveLength(4);
  });

  it.each(['owner', 'manager'] as const)('lets the %s close an assigned job without reassigning it', async role => {
    const state = emptyState();
    const database = fakeDatabase(state);
    const actor = role === 'owner' ? owner : { id: 'f27ea302-4614-40a7-a15b-52a2e690f023', name: 'Service Manager', role };
    await applyServiceJobCommand(database, {} as ClientSession, owner, createCommand());
    const start = serviceJobUpdateSchema.parse({ action: 'update', jobId, eventId: 'f27ea302-4614-40a7-a15b-52a2e690f020', divisionId: 'aquarium-service', expectedRevision: 1, status: 'in_progress' });
    await applyServiceJobCommand(database, {} as ClientSession, actor, start);
    const close = serviceJobUpdateSchema.parse({ action: 'update', jobId, eventId: 'f27ea302-4614-40a7-a15b-52a2e690f021', divisionId: 'aquarium-service', expectedRevision: 2, status: 'completed', completedChecklistIds: [checklistId], note: 'Visit completed and confirmed by technician.' });
    await applyServiceJobCommand(database, {} as ClientSession, actor, close);
    expect(state.service_jobs[0]).toMatchObject({ status: 'completed', assignedTechnicianId: technicianId, checklist: [{ completed: true, completedByUserId: actor.id }] });
    expect(state.service_job_events.at(-1)).toMatchObject({ status: 'completed', actorName: actor.name, actorId: actor.id, assignedTechnicianId: technicianId });
  });

  it('restricts technicians to their assigned jobs and forbids reassignment to another employee', async () => {
    const state = emptyState();
    const database = fakeDatabase(state);
    await applyServiceJobCommand(database, {} as ClientSession, owner, createCommand());
    const other = { id: otherTechnicianId, name: 'Other Tech', role: 'service_technician' };
    await expect(applyServiceJobCommand(database, {} as ClientSession, other, serviceJobUpdateSchema.parse({ action: 'update', jobId, eventId: 'f27ea302-4614-40a7-a15b-52a2e690f010', divisionId: 'aquarium-service', expectedRevision: 1, status: 'in_progress' }))).rejects.toThrow('SERVICE_JOB_UNAVAILABLE');
    await expect(applyServiceJobCommand(database, {} as ClientSession, technician, serviceJobUpdateSchema.parse({ action: 'update', jobId, eventId: 'f27ea302-4614-40a7-a15b-52a2e690f011', divisionId: 'aquarium-service', expectedRevision: 1, assignedTechnicianId: otherTechnicianId }))).rejects.toThrow('SERVICE_ASSIGNMENT_FORBIDDEN');
    expect(state.service_jobs[0]).toMatchObject({ status: 'assigned', assignedTechnicianId: technicianId, revision: 1 });
  });
});
