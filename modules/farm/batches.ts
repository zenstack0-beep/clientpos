import { createHash, randomUUID } from 'node:crypto';
import { type ClientSession, type Db } from 'mongodb';
import { hasPermission } from '@/lib/auth/permissions';
import { farmMortalitySchema, farmProductionSchema, type FarmMortalityDraft, type FarmProductionDraft } from '@/lib/validation/farm';

export function canSetFarmSellingPrice(role: string) {
  return hasPermission(role, 'farm.manage') && hasPermission(role, 'sales.price.override');
}

type Actor = { id: string; role: string };
const hash = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex');

export async function recordFarmProduction(database: Db, session: ClientSession, actor: Actor, draft: FarmProductionDraft) {
  if (!hasPermission(actor.role, 'farm.manage')) throw new Error('FARM_NOT_AUTHORIZED');
  if (draft.sellingUnitPrice !== undefined && !canSetFarmSellingPrice(actor.role)) throw new Error('FARM_PRICE_NOT_AUTHORIZED');
  const batchId = draft.batchId;
  const batches = database.collection('fish_batches');
  const existing = await batches.findOne({ id: batchId }, { session });
  const payloadHash = hash(draft);
  if (existing) {
    if (existing.createdByUserId !== actor.id || existing.payloadHash !== payloadHash) throw new Error('FARM_RECORD_CONFLICT');
    return { batchId, duplicate: true };
  }
  const now = new Date(), occurredAt = new Date(draft.occurredAt || now);
  let tankLabel = draft.tankLabel;
  if (draft.tankId) {
    const tank = await database.collection<{ id: string; name: string; status: string }>('farm_tanks').findOne({ id: draft.tankId, divisionId: draft.divisionId, status: 'active' }, { session });
    if (!tank) throw new Error('FARM_TANK_UNAVAILABLE');
    const updatedTank = await database.collection('farm_tanks').updateOne(
      { id: draft.tankId, divisionId: draft.divisionId, status: 'active' },
      { $inc: { currentFishCount: Number(draft.quantity), revision: 1 }, $set: { updatedAt: now } },
      { session }
    );
    if (updatedTank.matchedCount !== 1) throw new Error('FARM_TANK_CHANGED');
    tankLabel = tank.name;
  }
  await batches.insertOne({
    id: batchId, divisionId: draft.divisionId, batchCode: draft.batchCode, batchCodeNormalized: draft.batchCode.toLocaleLowerCase('en'),
    species: draft.species, ...(draft.tankId ? { tankId: draft.tankId } : {}), tankLabel, producedQuantity: draft.quantity, remainingQuantity: draft.quantity,
    ...(draft.sellingUnitPrice !== undefined ? { sellingUnitPrice: draft.sellingUnitPrice } : {}),
    costingStatus: 'pending-accounting-policy', status: 'active', notes: draft.notes, payloadHash,
    createdByUserId: actor.id, originMode: draft.originMode, occurredAt, createdAt: now, updatedAt: now, revision: 1
  }, { session });
  await database.collection('farm_events').insertOne({ id: batchId, type: 'production', divisionId: draft.divisionId, batchId, ...(draft.tankId ? { tankId: draft.tankId } : {}), quantity: draft.quantity, occurredAt, notes: draft.notes, createdByUserId: actor.id, originMode: draft.originMode, createdAt: now }, { session });
  return { batchId, duplicate: false };
}

export async function recordFarmMortality(database: Db, session: ClientSession, actor: Actor, draft: FarmMortalityDraft) {
  if (!hasPermission(actor.role, 'farm.manage')) throw new Error('FARM_NOT_AUTHORIZED');
  const events = database.collection('farm_events');
  const payloadHash = hash(draft);
  const existing = await events.findOne({ id: draft.eventId }, { session });
  if (existing) {
    if (existing.createdByUserId !== actor.id || existing.payloadHash !== payloadHash) throw new Error('FARM_RECORD_CONFLICT');
    return { eventId: draft.eventId, duplicate: true };
  }
  const batches = database.collection('fish_batches');
  const batch = await batches.findOne<{ id: string; remainingQuantity: string; tankId?: string }>({ id: draft.batchId, divisionId: draft.divisionId, status: 'active' }, { session });
  if (!batch) throw new Error('FARM_BATCH_UNAVAILABLE');
  if (draft.tankId && draft.tankId !== batch.tankId) throw new Error('FARM_BATCH_TANK_MISMATCH');
  const nextCount = Number(batch.remainingQuantity) - Number(draft.quantity);
  if (nextCount < 0) throw new Error('FARM_INSUFFICIENT_BATCH_STOCK');
  const now = new Date(), occurredAt = new Date(draft.occurredAt || now);
  const updatedBatch = await batches.updateOne({ id: draft.batchId, remainingQuantity: batch.remainingQuantity }, { $set: { remainingQuantity: String(nextCount), status: nextCount === 0 ? 'depleted' : 'active', updatedAt: now }, $inc: { revision: 1 } }, { session });
  if (updatedBatch.matchedCount !== 1) throw new Error('FARM_BATCH_CHANGED');
  if (batch.tankId) {
    const updatedTank = await database.collection('farm_tanks').updateOne(
      { id: batch.tankId, divisionId: draft.divisionId, currentFishCount: { $gte: Number(draft.quantity) } },
      { $inc: { currentFishCount: -Number(draft.quantity), revision: 1 }, $set: { updatedAt: now } },
      { session }
    );
    if (updatedTank.matchedCount !== 1) throw new Error('FARM_TANK_QUANTITY_CONFLICT');
  }
  await events.insertOne({ id: draft.eventId, type: 'mortality', divisionId: draft.divisionId, batchId: draft.batchId, ...(batch.tankId ? { tankId: batch.tankId } : {}), quantity: draft.quantity, reason: draft.reason, notes: draft.notes, occurredAt, payloadHash, createdByUserId: actor.id, originMode: draft.originMode, createdAt: now }, { session });
  return { eventId: draft.eventId, remainingQuantity: String(nextCount), duplicate: false };
}

export async function setFarmBatchSellingPrice(database: Db, session: ClientSession, actor: Actor, batchId: string, price: string) {
  if (!canSetFarmSellingPrice(actor.role)) throw new Error('FARM_PRICE_NOT_AUTHORIZED');
  const batches = database.collection<{ id: string; divisionId: string; sellingUnitPrice?: string; revision?: number; updatedAt?: Date }>('fish_batches');
  const filter = { id: batchId, divisionId: 'fish-farm' };
  const existing = await batches.findOne(filter, { session, projection: { sellingUnitPrice: 1 } });
  if (!existing) throw new Error('FARM_BATCH_UNAVAILABLE');
  if (existing.sellingUnitPrice === price) return price;
  const now = new Date();
  const result = await batches.updateOne(filter, { $set: { sellingUnitPrice: price, updatedAt: now }, $inc: { revision: 1 } }, { session });
  if (!result.matchedCount) throw new Error('FARM_BATCH_UNAVAILABLE');
  await database.collection('farm_batch_price_history').insertOne({
    id: randomUUID(), batchId, divisionId: 'fish-farm', previousSellingUnitPrice: existing.sellingUnitPrice ?? null,
    sellingUnitPrice: price, actorId: actor.id, occurredAt: now
  }, { session });
  return price;
}

export function parseFarmOperation(kind: 'farm.production' | 'farm.mortality', value: unknown) {
  return kind === 'farm.production' ? farmProductionSchema.safeParse(value) : farmMortalitySchema.safeParse(value);
}
