import { createHash } from 'node:crypto';
import { type ClientSession, type Db } from 'mongodb';
import { hasPermission } from '@/lib/auth/permissions';
import { farmMortalitySchema, farmProductionSchema, type FarmMortalityDraft, type FarmProductionDraft } from '@/lib/validation/farm';

type Actor = { id: string; role: string };
const hash = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex');

export async function recordFarmProduction(database: Db, session: ClientSession, actor: Actor, draft: FarmProductionDraft) {
  if (!hasPermission(actor.role, 'farm.manage')) throw new Error('FARM_NOT_AUTHORIZED');
  const batchId = draft.batchId;
  const batches = database.collection('fish_batches');
  const existing = await batches.findOne({ id: batchId }, { session });
  const payloadHash = hash(draft);
  if (existing) {
    if (existing.createdByUserId !== actor.id || existing.payloadHash !== payloadHash) throw new Error('FARM_RECORD_CONFLICT');
    return { batchId, duplicate: true };
  }
  const now = new Date(), occurredAt = new Date(draft.occurredAt || now);
  await batches.insertOne({
    id: batchId, divisionId: draft.divisionId, batchCode: draft.batchCode, batchCodeNormalized: draft.batchCode.toLocaleLowerCase('en'),
    species: draft.species, tankLabel: draft.tankLabel, producedQuantity: draft.quantity, remainingQuantity: draft.quantity,
    costingStatus: 'pending-accounting-policy', status: 'active', notes: draft.notes, payloadHash,
    createdByUserId: actor.id, originMode: draft.originMode, occurredAt, createdAt: now, updatedAt: now
  }, { session });
  await database.collection('farm_events').insertOne({ id: batchId, type: 'production', divisionId: draft.divisionId, batchId, quantity: draft.quantity, occurredAt, notes: draft.notes, createdByUserId: actor.id, originMode: draft.originMode, createdAt: now }, { session });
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
  const batch = await batches.findOne({ id: draft.batchId, divisionId: draft.divisionId, status: 'active' }, { session });
  if (!batch) throw new Error('FARM_BATCH_UNAVAILABLE');
  const nextCount = Number(batch.remainingQuantity) - Number(draft.quantity);
  if (nextCount < 0) throw new Error('FARM_INSUFFICIENT_BATCH_STOCK');
  const now = new Date(), occurredAt = new Date(draft.occurredAt || now);
  await batches.updateOne({ id: draft.batchId, remainingQuantity: batch.remainingQuantity }, { $set: { remainingQuantity: String(nextCount), status: nextCount === 0 ? 'depleted' : 'active', updatedAt: now } }, { session });
  await events.insertOne({ id: draft.eventId, type: 'mortality', divisionId: draft.divisionId, batchId: draft.batchId, quantity: draft.quantity, reason: draft.reason, notes: draft.notes, occurredAt, payloadHash, createdByUserId: actor.id, originMode: draft.originMode, createdAt: now }, { session });
  return { eventId: draft.eventId, remainingQuantity: String(nextCount), duplicate: false };
}

export function parseFarmOperation(kind: 'farm.production' | 'farm.mortality', value: unknown) {
  return kind === 'farm.production' ? farmProductionSchema.safeParse(value) : farmMortalitySchema.safeParse(value);
}
