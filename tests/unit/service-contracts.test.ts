import { describe, expect, it } from 'vitest';
import type { ClientSession, Db } from 'mongodb';
import { businessDateToday } from '@/lib/timezone';
import {
  serviceContractCommandSchema, serviceContractCreateSchema, serviceLocationCreateSchema, serviceLocationUpdateSchema
} from '@/lib/validation/service-contracts';
import { applyServiceContractCommand, createServiceContract, createServiceLocation, effectiveContractStatus, updateServiceLocation } from '@/modules/service/contracts';

type State = Record<string, Array<Record<string, unknown>>>;
const owner = { id: 'owner-1', name: 'Blue Water Owner', role: 'owner' };
const customerId = '847ea302-4614-40a7-a15b-52a2e690f001';
const locationId = '847ea302-4614-40a7-a15b-52a2e690f002';
const contractId = '847ea302-4614-40a7-a15b-52a2e690f003';
const employeeId = '847ea302-4614-40a7-a15b-52a2e690f004';

function matches(row: Record<string, unknown>, filter: Record<string, unknown>) {
  return Object.entries(filter).every(([key, value]) => {
    if (value && typeof value === 'object' && '$in' in value) return ((value as { $in: unknown[] }).$in).includes(row[key]);
    return row[key] === value;
  });
}

function fakeDatabase(state: State) {
  return {
    collection(name: string) {
      const rows = state[name] ||= [];
      return {
        async findOne(filter: Record<string, unknown>) { return rows.find(row => matches(row, filter)) || null; },
        async insertOne(row: Record<string, unknown>) {
          if (rows.some(candidate => candidate.id === row.id)) throw Object.assign(new Error('duplicate key'), { code: 11000 });
          rows.push(row); return { insertedId: row.id };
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

function baseState(): State {
  return {
    divisions: [{ id: 'aquarium-service', active: true }],
    customers: [{ id: customerId, name: 'Harbour Hotel', active: true }],
    users: [{ id: employeeId, name: 'Maya Tech', role: 'service_technician', active: true }],
    service_locations: [], service_location_events: [], service_contracts: [], service_contract_events: []
  };
}

function locationCommand() {
  return serviceLocationCreateSchema.parse({
    locationId, eventId: '847ea302-4614-40a7-a15b-52a2e690f005', customerId,
    name: 'Lobby aquarium', address: '1 Ocean Road, Colombo', contactName: 'Nimal Perera', contactPhone: '0115550101', accessNotes: 'Ask security'
  });
}

async function makeLocation(database: Db) {
  return createServiceLocation(database, {} as ClientSession, owner, locationCommand());
}

function contractCommand(id = contractId) {
  return serviceContractCreateSchema.parse({
    contractId: id, eventId: id === contractId ? '847ea302-4614-40a7-a15b-52a2e690f006' : '847ea302-4614-40a7-a15b-52a2e690f007', divisionId: 'aquarium-service',
    customerId, serviceLocationId: locationId, monthlyFee: '12500.00', billingFrequency: 'monthly', billingDay: 15,
    startDate: '2026-01-01', endDate: '2026-03-31', serviceFrequency: 'monthly', assignedEmployeeId: employeeId, paymentTerms: 'Due within 14 days'
  });
}

describe('service customer locations and contracts', () => {
  it('uses the business timezone for date-only contract status', () => {
    expect(businessDateToday(new Date('2026-12-10T19:00:00.000Z'))).toBe('2026-12-11');
    expect(effectiveContractStatus({ status: 'active', endDate: '2026-12-10' }, businessDateToday(new Date('2026-12-10T19:00:00.000Z')))).toBe('expired');
  });

  it('validates bounded locations, calendar dates, fees, and contract terms', () => {
    expect(serviceLocationCreateSchema.safeParse({ ...locationCommand(), accessNotes: 'x'.repeat(501) }).success).toBe(false);
    expect(serviceContractCreateSchema.safeParse({ ...contractCommand(), startDate: '2026-02-30' }).success).toBe(false);
    expect(serviceContractCreateSchema.safeParse({ ...contractCommand(), monthlyFee: '0' }).success).toBe(false);
    expect(serviceContractCreateSchema.safeParse({ ...contractCommand(), billingDay: 32 }).success).toBe(false);
    expect(serviceContractCreateSchema.safeParse({ ...contractCommand(), endDate: '2025-12-31' }).success).toBe(false);
    expect(serviceContractCommandSchema.safeParse({ action: 'suspend', contractId, eventId: locationId, expectedRevision: 1, reason: 'x' }).success).toBe(false);
  });

  it('creates locations from shared customer data and appends revision history', async () => {
    const state = baseState(), database = fakeDatabase(state);
    const first = await makeLocation(database);
    const retry = await makeLocation(database);
    expect(first).toMatchObject({ duplicate: false, location: { customerName: 'Harbour Hotel', name: 'Lobby aquarium', revision: 1 } });
    expect(retry).toMatchObject({ duplicate: true });
    const update = serviceLocationUpdateSchema.parse({ locationId, eventId: '847ea302-4614-40a7-a15b-52a2e690f007', expectedRevision: 1, address: '2 Ocean Road, Colombo', accessNotes: 'Call before entry' });
    const changed = await updateServiceLocation(database, {} as ClientSession, owner, update);
    expect(changed.location).toMatchObject({ address: '2 Ocean Road, Colombo', accessNotes: 'Call before entry', revision: 2 });
    expect(state.service_location_events).toHaveLength(2);
    expect(state.service_location_events[1]).toMatchObject({ eventType: 'updated', before: { address: '1 Ocean Road, Colombo' }, after: { address: '2 Ocean Road, Colombo' } });
    await expect(updateServiceLocation(database, {} as ClientSession, owner, serviceLocationUpdateSchema.parse({ locationId, eventId: '847ea302-4614-40a7-a15b-52a2e690f008', expectedRevision: 1, active: false }))).rejects.toThrow('SERVICE_LOCATION_CHANGED');
  });

  it('creates an audited monthly contract for a saved customer location and prevents another current contract', async () => {
    const state = baseState(), database = fakeDatabase(state);
    await makeLocation(database);
    const command = contractCommand();
    const first = await createServiceContract(database, {} as ClientSession, owner, command);
    const replay = await createServiceContract(database, {} as ClientSession, owner, command);
    expect(first).toMatchObject({ duplicate: false, contract: { contractNumber: `SC-${contractId.replaceAll('-', '').slice(0, 16).toUpperCase()}`, customerName: 'Harbour Hotel', serviceLocationName: 'Lobby aquarium', monthlyFee: '12500.00', status: 'active', isCurrent: true, assignedEmployeeName: 'Maya Tech' } });
    expect(replay).toMatchObject({ duplicate: true });
    await expect(createServiceContract(database, {} as ClientSession, owner, contractCommand('947ea302-4614-40a7-a15b-52a2e690f009'))).rejects.toThrow('SERVICE_LOCATION_HAS_CONTRACT');
    expect(state.service_contract_events).toHaveLength(1);
  });

  it('supports renewal, suspension, resumption, cancellation and next-term creation with audited revisions', async () => {
    const state = baseState(), database = fakeDatabase(state);
    await makeLocation(database);
    await createServiceContract(database, {} as ClientSession, owner, contractCommand());
    const renew = serviceContractCommandSchema.parse({ action: 'renew', contractId, eventId: '947ea302-4614-40a7-a15b-52a2e690f001', expectedRevision: 1, newEndDate: '2099-03-31', monthlyFee: '14000.00', reason: 'Annual renewal' });
    await applyServiceContractCommand(database, {} as ClientSession, owner, renew);
    expect(state.service_contracts[0]).toMatchObject({ status: 'active', endDate: '2099-03-31', revision: 2 });
    expect(state.service_contracts[0].monthlyFee?.toString()).toBe('14000.00');
    const suspend = serviceContractCommandSchema.parse({ action: 'suspend', contractId, eventId: '947ea302-4614-40a7-a15b-52a2e690f002', expectedRevision: 2, reason: 'Customer requested pause' });
    await applyServiceContractCommand(database, {} as ClientSession, owner, suspend);
    const resume = serviceContractCommandSchema.parse({ action: 'resume', contractId, eventId: '947ea302-4614-40a7-a15b-52a2e690f003', expectedRevision: 3, reason: 'Service resumed' });
    await applyServiceContractCommand(database, {} as ClientSession, owner, resume);
    const cancel = serviceContractCommandSchema.parse({ action: 'cancel', contractId, eventId: '947ea302-4614-40a7-a15b-52a2e690f004', expectedRevision: 4, reason: 'Agreement ended' });
    await applyServiceContractCommand(database, {} as ClientSession, owner, cancel);
    expect(state.service_contracts[0]).toMatchObject({ status: 'cancelled', isCurrent: false, revision: 5, cancellationReason: 'Agreement ended' });
    expect(effectiveContractStatus({ status: 'active', endDate: '2020-01-01' }, '2026-12-11')).toBe('expired');
    expect(state.service_contract_events).toHaveLength(5);
    await createServiceContract(database, {} as ClientSession, owner, contractCommand('947ea302-4614-40a7-a15b-52a2e690f005'));
    expect(state.service_contracts).toHaveLength(2);
  });

  it('does not deactivate a location with a current service contract', async () => {
    const state = baseState(), database = fakeDatabase(state);
    await makeLocation(database);
    await createServiceContract(database, {} as ClientSession, owner, contractCommand());
    const deactivate = serviceLocationUpdateSchema.parse({ locationId, eventId: '947ea302-4614-40a7-a15b-52a2e690f006', expectedRevision: 1, active: false });
    await expect(updateServiceLocation(database, {} as ClientSession, owner, deactivate)).rejects.toThrow('SERVICE_LOCATION_HAS_CONTRACT');
    expect(state.service_locations[0]).toMatchObject({ active: true, revision: 1 });
  });
});
