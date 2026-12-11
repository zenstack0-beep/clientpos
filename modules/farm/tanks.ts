import { createHash } from 'node:crypto';
import { Decimal128, type ClientSession, type Db } from 'mongodb';
import { hasPermission } from '@/lib/auth/permissions';
import { farmTankCreateSchema, farmTankStatusSchema, type FarmTankCreateDraft, type FarmTankStatusDraft } from '@/lib/validation/farm';

type Actor = { id: string; role: string };
type TankStatus = 'active' | 'maintenance' | 'inactive';
type FarmTank = { id: string; divisionId: string; name: string; status: TankStatus; currentFishCount: number };
const hash = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex');

export async function recordFarmTank(database: Db, session: ClientSession, actor: Actor, draft: FarmTankCreateDraft) {
  if (!hasPermission(actor.role, 'farm.manage')) throw new Error('FARM_NOT_AUTHORIZED');
  const tanks = database.collection('farm_tanks');
  const payloadHash = hash(draft);
  const existing = await tanks.findOne({ id: draft.tankId }, { session });
  if (existing) {
    if (existing.createdByUserId !== actor.id || existing.payloadHash !== payloadHash) throw new Error('FARM_TANK_ID_CONFLICT');
    return { tankId: draft.tankId, duplicate: true };
  }

  const now = new Date();
  const occurredAt = new Date(draft.occurredAt || now);
  await tanks.insertOne({
    id: draft.tankId,
    divisionId: draft.divisionId,
    name: draft.name,
    nameNormalized: draft.name.toLocaleLowerCase('en'),
    type: draft.type,
    capacityLitres: Decimal128.fromString(draft.capacityLitres),
    currentFishCount: 0,
    status: draft.status,
    location: draft.location,
    notes: draft.notes,
    payloadHash,
    createdByUserId: actor.id,
    originMode: draft.originMode,
    occurredAt,
    createdAt: now,
    updatedAt: now,
    revision: 1
  }, { session });
  await database.collection('farm_tank_events').insertOne({
    id: draft.eventId,
    divisionId: draft.divisionId,
    tankId: draft.tankId,
    type: 'tank.created',
    tankName: draft.name,
    tankType: draft.type,
    capacityLitres: Decimal128.fromString(draft.capacityLitres),
    status: draft.status,
    location: draft.location,
    notes: draft.notes,
    occurredAt,
    createdByUserId: actor.id,
    originMode: draft.originMode,
    createdAt: now
  }, { session });
  return { tankId: draft.tankId, duplicate: false };
}

export async function recordFarmTankStatus(database: Db, session: ClientSession, actor: Actor, draft: FarmTankStatusDraft) {
  if (!hasPermission(actor.role, 'farm.manage')) throw new Error('FARM_NOT_AUTHORIZED');
  const events = database.collection('farm_tank_events');
  const payloadHash = hash(draft);
  const existingEvent = await events.findOne({ id: draft.eventId }, { session });
  if (existingEvent) {
    if (existingEvent.createdByUserId !== actor.id || existingEvent.payloadHash !== payloadHash) throw new Error('FARM_TANK_EVENT_CONFLICT');
    return { tankId: draft.tankId, eventId: draft.eventId, duplicate: true };
  }

  const tanks = database.collection<FarmTank>('farm_tanks');
  const tank = await tanks.findOne({ id: draft.tankId, divisionId: draft.divisionId }, { session });
  if (!tank) throw new Error('FARM_TANK_UNAVAILABLE');
  if (tank.status === draft.status) throw new Error('FARM_TANK_STATUS_UNCHANGED');
  if (draft.status === 'inactive' && tank.currentFishCount > 0) throw new Error('FARM_TANK_HAS_FISH');

  const now = new Date();
  const occurredAt = new Date(draft.occurredAt || now);
  const updated = await tanks.updateOne(
    { id: draft.tankId, divisionId: draft.divisionId, status: tank.status, currentFishCount: tank.currentFishCount },
    { $set: { status: draft.status, updatedAt: now }, $inc: { revision: 1 } },
    { session }
  );
  if (updated.matchedCount !== 1) throw new Error('FARM_TANK_CHANGED');
  await events.insertOne({
    id: draft.eventId,
    divisionId: draft.divisionId,
    tankId: draft.tankId,
    type: 'tank.status_changed',
    previousStatus: tank.status,
    status: draft.status,
    notes: draft.notes,
    payloadHash,
    occurredAt,
    createdByUserId: actor.id,
    originMode: draft.originMode,
    createdAt: now
  }, { session });
  return { tankId: draft.tankId, eventId: draft.eventId, duplicate: false };
}

export function parseFarmTankCreate(value: unknown) { return farmTankCreateSchema.safeParse(value); }
export function parseFarmTankStatus(value: unknown) { return farmTankStatusSchema.safeParse(value); }
