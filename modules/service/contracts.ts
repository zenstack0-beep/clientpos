import { createHash } from 'node:crypto';
import { Decimal128, type ClientSession, type Db } from 'mongodb';
import { hasPermission } from '@/lib/auth/permissions';
import type { ServiceContractCommand, ServiceContractCreate, ServiceLocationCreate, ServiceLocationUpdate } from '@/lib/validation/service-contracts';
import { businessDateToday } from '@/lib/timezone';

type Actor = { id: string; name: string; role: string };
type LocationEvent = { id: string; locationId: string; actorId: string; actorName: string; createdByUserId: string; payloadHash: string; eventType: string; summary: string; changedFields: string[]; before?: Record<string, unknown>; after?: Record<string, unknown>; occurredAt: Date; createdAt: Date };
type ContractEvent = { id: string; contractId: string; divisionId: 'aquarium-service'; actorId: string; actorName: string; createdByUserId: string; payloadHash: string; eventType: string; summary: string; changedFields: string[]; before?: Record<string, unknown>; after?: Record<string, unknown>; reason?: string; occurredAt: Date; createdAt: Date };

export type ServiceLocationRecord = {
  id: string; customerId: string; customerName: string; name: string; nameNormalized: string; address: string;
  contactName: string; contactPhone: string; accessNotes: string; active: boolean; revision: number;
  createdByUserId: string; payloadHash: string; createdAt: Date; updatedAt: Date;
};

export type ServiceContractRecord = {
  id: string; contractNumber: string; divisionId: 'aquarium-service'; customerId: string; customerName: string;
  serviceLocationId: string; serviceLocationName: string; serviceAddress: string; monthlyFee: Decimal128;
  billingFrequency: 'monthly' | 'quarterly' | 'annually'; billingDay: number; startDate: string; endDate?: string | null;
  serviceFrequency: 'weekly' | 'fortnightly' | 'monthly' | 'quarterly'; assignedEmployeeId?: string | null;
  assignedEmployeeName?: string | null; paymentTerms: string; status: 'active' | 'suspended' | 'cancelled';
  isCurrent: boolean; revision: number; suspendedAt?: Date; suspensionReason?: string; cancelledAt?: Date;
  cancellationReason?: string; createdByUserId: string; payloadHash: string; createdAt: Date; updatedAt: Date;
};

const canonical = (value: unknown): string => {
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
  if (value && typeof value === 'object') return `{${Object.entries(value).sort(([a], [b]) => a.localeCompare(b)).map(([key, child]) => `${JSON.stringify(key)}:${canonical(child)}`).join(',')}}`;
  return JSON.stringify(value) ?? 'null';
};
const digest = (value: unknown) => createHash('sha256').update(canonical(value)).digest('hex');
const lower = (value: string) => value.trim().toLocaleLowerCase('en');
const isAdministrator = (actor: Actor) => actor.role === 'owner' || actor.role === 'manager';
const locationView = (location: ServiceLocationRecord) => ({
  id: location.id, customerId: location.customerId, customerName: location.customerName, name: location.name,
  address: location.address, contactName: location.contactName, contactPhone: location.contactPhone,
  accessNotes: location.accessNotes, active: location.active, revision: location.revision,
  createdAt: location.createdAt, updatedAt: location.updatedAt
});
const contractView = (contract: ServiceContractRecord) => ({
  id: contract.id, contractNumber: contract.contractNumber, divisionId: contract.divisionId,
  customerId: contract.customerId, customerName: contract.customerName, serviceLocationId: contract.serviceLocationId,
  serviceLocationName: contract.serviceLocationName, serviceAddress: contract.serviceAddress,
  monthlyFee: contract.monthlyFee.toString(), billingFrequency: contract.billingFrequency, billingDay: contract.billingDay,
  startDate: contract.startDate, ...(contract.endDate ? { endDate: contract.endDate } : {}),
  serviceFrequency: contract.serviceFrequency, assignedEmployeeId: contract.assignedEmployeeId || null,
  assignedEmployeeName: contract.assignedEmployeeName || null, paymentTerms: contract.paymentTerms,
  status: contract.status, isCurrent: contract.isCurrent, revision: contract.revision,
  ...(contract.suspendedAt ? { suspendedAt: contract.suspendedAt, suspensionReason: contract.suspensionReason } : {}),
  ...(contract.cancelledAt ? { cancelledAt: contract.cancelledAt, cancellationReason: contract.cancellationReason } : {}),
  createdAt: contract.createdAt, updatedAt: contract.updatedAt
});

function assertAdministrator(actor: Actor) {
  if (!isAdministrator(actor) || !hasPermission(actor.role, 'service.manage')) throw new Error('SERVICE_ADMIN_FORBIDDEN');
}

function locationSnapshot(location: ServiceLocationRecord) {
  return { name: location.name, address: location.address, contactName: location.contactName, contactPhone: location.contactPhone };
}

async function currentLocation(database: Db, session: ClientSession, locationId: string, customerId?: string) {
  const filter = { id: locationId, active: true, ...(customerId ? { customerId } : {}) };
  const location = await database.collection<ServiceLocationRecord>('service_locations').findOne(filter, { session });
  if (!location) throw new Error('SERVICE_LOCATION_UNAVAILABLE');
  return location;
}

async function serviceEmployee(database: Db, session: ClientSession, userId?: string | null) {
  if (!userId) return null;
  const user = await database.collection<{ id: string; name: string; role: string; active: boolean }>('users')
    .findOne({ id: userId, active: true }, { session, projection: { _id: 0, id: 1, name: 1, role: 1, active: 1 } });
  if (!user || !hasPermission(user.role, 'service.manage')) throw new Error('SERVICE_EMPLOYEE_UNAVAILABLE');
  return user;
}

export async function createServiceLocation(database: Db, session: ClientSession, actor: Actor, command: ServiceLocationCreate) {
  assertAdministrator(actor);
  const locations = database.collection<ServiceLocationRecord>('service_locations');
  const events = database.collection<LocationEvent>('service_location_events');
  const payloadHash = digest(command);
  const existing = await locations.findOne({ id: command.locationId }, { session });
  if (existing) {
    if (existing.createdByUserId !== actor.id || existing.payloadHash !== payloadHash) throw new Error('SERVICE_LOCATION_ID_CONFLICT');
    return { location: locationView(existing), duplicate: true };
  }
  if (!await database.collection('divisions').findOne({ id: 'aquarium-service', active: true }, { session, projection: { _id: 0, id: 1 } })) throw new Error('SERVICE_DIVISION_UNAVAILABLE');
  const customer = await database.collection<{ id: string; name: string; active: boolean }>('customers')
    .findOne({ id: command.customerId, active: true }, { session, projection: { _id: 0, id: 1, name: 1, active: 1 } });
  if (!customer) throw new Error('SERVICE_CUSTOMER_UNAVAILABLE');
  const now = new Date();
  const location: ServiceLocationRecord = {
    id: command.locationId, customerId: customer.id, customerName: customer.name, name: command.name,
    nameNormalized: lower(command.name), address: command.address, contactName: command.contactName,
    contactPhone: command.contactPhone, accessNotes: command.accessNotes, active: true, revision: 1,
    createdByUserId: actor.id, payloadHash, createdAt: now, updatedAt: now
  };
  await locations.insertOne(location, { session });
  await events.insertOne({
    id: command.eventId, locationId: location.id, actorId: actor.id, actorName: actor.name,
    createdByUserId: actor.id, payloadHash, eventType: 'created', summary: 'Service location created',
    changedFields: ['created'], after: locationSnapshot(location), occurredAt: now, createdAt: now
  }, { session });
  return { location: locationView(location), duplicate: false };
}

export async function updateServiceLocation(database: Db, session: ClientSession, actor: Actor, command: ServiceLocationUpdate) {
  assertAdministrator(actor);
  const locations = database.collection<ServiceLocationRecord>('service_locations');
  const events = database.collection<LocationEvent>('service_location_events');
  const payloadHash = digest(command);
  const priorEvent = await events.findOne({ id: command.eventId }, { session });
  if (priorEvent) {
    if (priorEvent.locationId !== command.locationId || priorEvent.createdByUserId !== actor.id || priorEvent.payloadHash !== payloadHash) throw new Error('SERVICE_LOCATION_EVENT_CONFLICT');
    const current = await locations.findOne({ id: command.locationId }, { session });
    if (!current) throw new Error('SERVICE_LOCATION_UNAVAILABLE');
    return { location: locationView(current), duplicate: true };
  }
  const current = await locations.findOne({ id: command.locationId }, { session });
  if (!current) throw new Error('SERVICE_LOCATION_UNAVAILABLE');
  if (current.revision !== command.expectedRevision) throw new Error('SERVICE_LOCATION_CHANGED');
  if (!current.active && command.active !== true) throw new Error('SERVICE_LOCATION_INACTIVE');
  if (command.active === false && await database.collection('service_contracts').findOne({ serviceLocationId: current.id, isCurrent: true }, { session, projection: { _id: 0, id: 1 } })) throw new Error('SERVICE_LOCATION_HAS_CONTRACT');

  const set: Record<string, unknown> = { updatedAt: new Date() };
  const changedFields: string[] = [];
  const before: Record<string, unknown> = {}, after: Record<string, unknown> = {};
  const changes = { name: command.name, address: command.address, contactName: command.contactName, contactPhone: command.contactPhone, accessNotes: command.accessNotes, active: command.active };
  for (const [key, value] of Object.entries(changes)) {
    if (value === undefined || current[key as keyof ServiceLocationRecord] === value) continue;
    set[key] = key === 'name' ? value : value;
    if (key === 'name') set.nameNormalized = lower(value as string);
    before[key] = current[key as keyof ServiceLocationRecord]; after[key] = value; changedFields.push(key);
  }
  if (!changedFields.length) throw new Error('SERVICE_LOCATION_NO_CHANGE');
  const result = await locations.updateOne({ id: current.id, revision: command.expectedRevision }, { $set: set, $inc: { revision: 1 } }, { session });
  if (result.matchedCount !== 1) throw new Error('SERVICE_LOCATION_CHANGED');
  const updated = await locations.findOne({ id: current.id }, { session });
  if (!updated) throw new Error('SERVICE_LOCATION_UNAVAILABLE');
  const now = new Date();
  await events.insertOne({
    id: command.eventId, locationId: current.id, actorId: actor.id, actorName: actor.name,
    createdByUserId: actor.id, payloadHash, eventType: command.active === false ? 'deactivated' : command.active === true ? 'reactivated' : 'updated',
    summary: command.active === false ? 'Service location deactivated' : command.active === true ? 'Service location reactivated' : 'Service location updated',
    changedFields, before, after, occurredAt: now, createdAt: now
  }, { session });
  return { location: locationView(updated), duplicate: false };
}

export async function createServiceContract(database: Db, session: ClientSession, actor: Actor, command: ServiceContractCreate) {
  assertAdministrator(actor);
  const contracts = database.collection<ServiceContractRecord>('service_contracts');
  const events = database.collection<ContractEvent>('service_contract_events');
  const payloadHash = digest(command);
  const existing = await contracts.findOne({ id: command.contractId }, { session });
  if (existing) {
    if (existing.createdByUserId !== actor.id || existing.payloadHash !== payloadHash) throw new Error('SERVICE_CONTRACT_ID_CONFLICT');
    return { contract: contractView(existing), duplicate: true };
  }
  if (!await database.collection('divisions').findOne({ id: command.divisionId, active: true }, { session, projection: { _id: 0, id: 1 } })) throw new Error('SERVICE_DIVISION_UNAVAILABLE');
  const customer = await database.collection<{ id: string; name: string; active: boolean }>('customers')
    .findOne({ id: command.customerId, active: true }, { session, projection: { _id: 0, id: 1, name: 1, active: 1 } });
  if (!customer) throw new Error('SERVICE_CUSTOMER_UNAVAILABLE');
  const location = await currentLocation(database, session, command.serviceLocationId, command.customerId);
  const employee = await serviceEmployee(database, session, command.assignedEmployeeId);
  if (!employee && command.assignedEmployeeId) throw new Error('SERVICE_EMPLOYEE_UNAVAILABLE');
  const activeContract = await contracts.findOne({ serviceLocationId: command.serviceLocationId, isCurrent: true }, { session, projection: { _id: 0, id: 1 } });
  if (activeContract) throw new Error('SERVICE_LOCATION_HAS_CONTRACT');
  const now = new Date();
  const contract: ServiceContractRecord = {
    id: command.contractId, contractNumber: `SC-${command.contractId.replaceAll('-', '').slice(0, 16).toUpperCase()}`,
    divisionId: command.divisionId, customerId: customer.id, customerName: customer.name,
    serviceLocationId: location.id, serviceLocationName: location.name, serviceAddress: location.address,
    monthlyFee: Decimal128.fromString(command.monthlyFee), billingFrequency: command.billingFrequency,
    billingDay: command.billingDay, startDate: command.startDate, ...(command.endDate ? { endDate: command.endDate } : {}),
    serviceFrequency: command.serviceFrequency, ...(employee ? { assignedEmployeeId: employee.id, assignedEmployeeName: employee.name } : {}),
    paymentTerms: command.paymentTerms, status: 'active', isCurrent: true, revision: 1,
    createdByUserId: actor.id, payloadHash, createdAt: now, updatedAt: now
  };
  await contracts.insertOne(contract, { session });
  await events.insertOne({
    id: command.eventId, contractId: contract.id, divisionId: contract.divisionId,
    actorId: actor.id, actorName: actor.name, createdByUserId: actor.id, payloadHash,
    eventType: 'created', summary: 'Monthly service contract created', changedFields: ['created'],
    after: { monthlyFee: command.monthlyFee, billingFrequency: command.billingFrequency, billingDay: command.billingDay, startDate: command.startDate, endDate: command.endDate || null, serviceFrequency: command.serviceFrequency, assignedEmployeeId: employee?.id || null },
    occurredAt: now, createdAt: now
  }, { session });
  return { contract: contractView(contract), duplicate: false };
}

function dateAfter(candidate: string, previous?: string) { return !previous || candidate > previous; }

export async function applyServiceContractCommand(database: Db, session: ClientSession, actor: Actor, command: ServiceContractCommand) {
  assertAdministrator(actor);
  const contracts = database.collection<ServiceContractRecord>('service_contracts');
  const events = database.collection<ContractEvent>('service_contract_events');
  const payloadHash = digest(command);
  const priorEvent = await events.findOne({ id: command.eventId }, { session });
  if (priorEvent) {
    if (priorEvent.contractId !== command.contractId || priorEvent.createdByUserId !== actor.id || priorEvent.payloadHash !== payloadHash) throw new Error('SERVICE_CONTRACT_EVENT_CONFLICT');
    const current = await contracts.findOne({ id: command.contractId }, { session });
    if (!current) throw new Error('SERVICE_CONTRACT_UNAVAILABLE');
    return { contract: contractView(current), duplicate: true };
  }
  const current = await contracts.findOne({ id: command.contractId, divisionId: 'aquarium-service' }, { session });
  if (!current) throw new Error('SERVICE_CONTRACT_UNAVAILABLE');
  if (current.revision !== command.expectedRevision) throw new Error('SERVICE_CONTRACT_CHANGED');
  if (current.status === 'cancelled') throw new Error('SERVICE_CONTRACT_TERMINAL');

  const now = new Date();
  const set: Record<string, unknown> = { updatedAt: now };
  const before: Record<string, unknown> = {};
  const after: Record<string, unknown> = {};
  const changedFields: string[] = [];
  const setField = (field: string, oldValue: unknown, newValue: unknown) => {
    if (newValue === undefined || oldValue === newValue) return;
    set[field] = newValue; before[field] = oldValue ?? null; after[field] = newValue; changedFields.push(field);
  };

  if (command.action === 'update') {
    const nextStart = command.startDate ?? current.startDate;
    const nextEnd = command.endDate === undefined ? current.endDate : command.endDate;
    if (nextEnd && nextEnd < nextStart) throw new Error('SERVICE_CONTRACT_DATE_RANGE');
    if (command.monthlyFee && current.monthlyFee.toString() !== command.monthlyFee) {
      set.monthlyFee = Decimal128.fromString(command.monthlyFee); before.monthlyFee = current.monthlyFee.toString(); after.monthlyFee = command.monthlyFee; changedFields.push('monthlyFee');
    }
    setField('billingFrequency', current.billingFrequency, command.billingFrequency);
    setField('billingDay', current.billingDay, command.billingDay);
    setField('startDate', current.startDate, command.startDate);
    if (command.endDate !== undefined && (current.endDate || null) !== (nextEnd || null)) {
      set.endDate = nextEnd || null; before.endDate = current.endDate || null; after.endDate = nextEnd || null; changedFields.push('endDate');
    }
    setField('serviceFrequency', current.serviceFrequency, command.serviceFrequency);
    setField('paymentTerms', current.paymentTerms, command.paymentTerms);
    if (command.assignedEmployeeId !== undefined && (command.assignedEmployeeId || null) !== (current.assignedEmployeeId || null)) {
      const employee = await serviceEmployee(database, session, command.assignedEmployeeId);
      set.assignedEmployeeId = employee?.id || null; set.assignedEmployeeName = employee?.name || null;
      before.assignedEmployeeId = current.assignedEmployeeId || null; after.assignedEmployeeId = employee?.id || null;
      changedFields.push('assignedEmployeeId');
    }
  } else if (command.action === 'suspend') {
    if (current.status !== 'active') throw new Error('SERVICE_CONTRACT_STATE_INVALID');
    set.status = 'suspended'; set.suspendedAt = now; set.suspensionReason = command.reason;
    changedFields.push('status', 'suspensionReason'); before.status = current.status; after.status = 'suspended'; after.suspensionReason = command.reason;
  } else if (command.action === 'resume') {
    if (current.status !== 'suspended') throw new Error('SERVICE_CONTRACT_STATE_INVALID');
    if (current.endDate && current.endDate < now.toISOString().slice(0, 10)) throw new Error('SERVICE_CONTRACT_RENEWAL_REQUIRED');
    set.status = 'active'; set.suspendedAt = null; set.suspensionReason = null;
    changedFields.push('status'); before.status = current.status; after.status = 'active';
    if (command.reason) { changedFields.push('resumeReason'); after.resumeReason = command.reason; }
  } else if (command.action === 'renew') {
    const today = businessDateToday(now);
    if (command.newEndDate <= today || !dateAfter(command.newEndDate, current.endDate || current.startDate)) throw new Error('SERVICE_CONTRACT_RENEWAL_DATE_INVALID');
    set.endDate = command.newEndDate; before.endDate = current.endDate || null; after.endDate = command.newEndDate; changedFields.push('endDate');
    if (command.monthlyFee && current.monthlyFee.toString() !== command.monthlyFee) {
      set.monthlyFee = Decimal128.fromString(command.monthlyFee); before.monthlyFee = current.monthlyFee.toString(); after.monthlyFee = command.monthlyFee; changedFields.push('monthlyFee');
    }
    after.renewalReason = command.reason || '';
  } else {
    if (!['active', 'suspended'].includes(current.status)) throw new Error('SERVICE_CONTRACT_STATE_INVALID');
    set.status = 'cancelled'; set.isCurrent = false; set.cancelledAt = now; set.cancellationReason = command.reason;
    changedFields.push('status', 'cancellationReason'); before.status = current.status; after.status = 'cancelled'; after.cancellationReason = command.reason;
  }
  if (!changedFields.length) throw new Error('SERVICE_CONTRACT_NO_CHANGE');
  const result = await contracts.updateOne({ id: current.id, revision: command.expectedRevision }, { $set: set, $inc: { revision: 1 } }, { session });
  if (result.matchedCount !== 1) throw new Error('SERVICE_CONTRACT_CHANGED');
  const updated = await contracts.findOne({ id: current.id }, { session });
  if (!updated) throw new Error('SERVICE_CONTRACT_UNAVAILABLE');
  const eventType = command.action;
  const summary = command.action === 'update' ? 'Service contract terms updated' : command.action === 'renew' ? 'Service contract renewed' : command.action === 'suspend' ? 'Service contract suspended' : command.action === 'resume' ? 'Service contract resumed' : 'Service contract cancelled';
  await events.insertOne({
    id: command.eventId, contractId: current.id, divisionId: current.divisionId, actorId: actor.id,
    actorName: actor.name, createdByUserId: actor.id, payloadHash, eventType, summary, changedFields,
    before, after, ...('reason' in command && command.reason ? { reason: command.reason } : {}),
    occurredAt: now, createdAt: now
  }, { session });
  return { contract: contractView(updated), duplicate: false };
}

export function effectiveContractStatus(contract: Pick<ServiceContractRecord, 'status' | 'endDate'>, today = businessDateToday()) {
  return contract.status === 'active' && contract.endDate && contract.endDate < today ? 'expired' : contract.status;
}
