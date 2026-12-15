import { createHash } from 'node:crypto';
import { Decimal128, MongoServerError, type Db, type Filter } from 'mongodb';
import { hasPermission } from '@/lib/auth/permissions';
import { money, quantity } from '@/lib/financial/decimal';
import { pagination } from '@/lib/pagination';
import { businessDateToday } from '@/lib/timezone';
import type { ServiceFuelDraft, ServiceFuelFilters } from '@/lib/validation/service-fuel';

export const SERVICE_FUEL_COLLECTION = 'service_fuel_expenses';
const divisionId = 'aquarium-service';
type FuelActor = { id: string; name: string; role: string };

type FuelExpense = {
  _id: string;
  divisionId: typeof divisionId;
  refuelDate: string;
  vehicle: string;
  amount: Decimal128;
  litres?: Decimal128;
  reference: string;
  notes: string;
  createdByUserId: string;
  recordedBy: string;
  createdAt: Date;
  requestHash: string;
  voided?: { reason: string; by: string; byName: string; at: Date };
};

export function canReadServiceFuel(role: string) {
  return hasPermission(role, 'service.manage') && hasPermission(role, 'accounting.read');
}

export function canRecordServiceFuel(role: string) {
  return canReadServiceFuel(role) && hasPermission(role, 'accounting.post');
}

function publicExpense(row: FuelExpense) {
  return {
    id: row._id, refuelDate: row.refuelDate, vehicle: row.vehicle, amount: money(row.amount.toString()).toFixed(2),
    litres: row.litres ? quantity(row.litres.toString()).toFixed(3) : null,
    reference: row.reference, notes: row.notes, recordedBy: row.recordedBy, voided: row.voided && { reason: row.voided.reason, byName: row.voided.byName, at: row.voided.at.toISOString() }
  };
}

export async function recordServiceFuelExpense(database: Db, actor: FuelActor, draft: ServiceFuelDraft, now = new Date()) {
  if (!canRecordServiceFuel(actor.role)) throw new Error('SERVICE_FUEL_FORBIDDEN');
  if (draft.refuelDate > businessDateToday(now)) throw new Error('SERVICE_FUEL_FUTURE_DATE');
  const amount = money(draft.amount).toFixed(2);
  const litres = draft.litres ? quantity(draft.litres).toFixed(3) : undefined;
  const requestHash = createHash('sha256').update(JSON.stringify([
    draft.refuelDate, draft.vehicle, amount, litres ?? null, draft.reference, draft.notes
  ])).digest('hex');
  // A single-document insert keeps the data and audit stamp atomic. Mongo's _id protects retries.
  const row: FuelExpense = {
    _id: draft.eventId, divisionId, refuelDate: draft.refuelDate, vehicle: draft.vehicle,
    amount: Decimal128.fromString(amount), ...(litres ? { litres: Decimal128.fromString(litres) } : {}),
    reference: draft.reference, notes: draft.notes, createdByUserId: actor.id, recordedBy: actor.name,
    createdAt: now, requestHash
  };
  const expenses = database.collection<FuelExpense>(SERVICE_FUEL_COLLECTION);
  try {
    await expenses.insertOne(row);
    return { expense: publicExpense(row), duplicate: false };
  } catch (error) {
    if (!(error instanceof MongoServerError) || error.code !== 11000) throw error;
    const existing = await expenses.findOne({ _id: row._id, divisionId });
    if (!existing || existing.createdByUserId !== actor.id || existing.requestHash !== requestHash) {
      throw new Error('SERVICE_FUEL_DUPLICATE_CONFLICT');
    }
    return { expense: publicExpense(existing), duplicate: true };
  }
}

export async function readServiceFuelExpenses(database: Db, role: string, filters: ServiceFuelFilters, page: string | string[] | undefined) {
  if (!canReadServiceFuel(role)) throw new Error('SERVICE_FUEL_FORBIDDEN');
  const expenses = database.collection<FuelExpense>(SERVICE_FUEL_COLLECTION);
  const range = { ...(filters.from ? { $gte: filters.from } : {}), ...(filters.to ? { $lte: filters.to } : {}) };
  const match: Filter<FuelExpense> = {
    divisionId, ...(filters.vehicle ? { vehicle: filters.vehicle } : {}),
    ...(filters.from || filters.to ? { refuelDate: range } : {})
  };
  const [summary] = await expenses.aggregate<{ count: number; activeCount: number; total: Decimal128 }>([
    { $match: match }, { $group: { _id: null, count: { $sum: 1 }, activeCount: { $sum: { $cond: [{ $ifNull: ['$voided', false] }, 0, 1] } }, total: { $sum: { $cond: [{ $ifNull: ['$voided', false] }, 0, '$amount'] } } } }
  ]).toArray();
  const paging = pagination(page, summary?.count ?? 0);
  const rows = summary ? await expenses.find(match, {
    projection: { _id: 1, refuelDate: 1, vehicle: 1, amount: 1, litres: 1, reference: 1, notes: 1, recordedBy: 1, voided: 1 },
    sort: { refuelDate: -1, createdAt: -1, _id: -1 }, skip: paging.offset, limit: paging.pageSize
  }).toArray() : [];
  return { rows: rows.map(publicExpense), paging, activeCount: summary?.activeCount ?? 0, total: money(summary?.total.toString() ?? '0').toFixed(2) };
}
