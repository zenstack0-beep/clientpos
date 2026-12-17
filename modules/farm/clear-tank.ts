import { createHash } from 'node:crypto';
import type { ClientSession, Db } from 'mongodb';
import { z } from 'zod';
import { hasPermission } from '@/lib/auth/permissions';

const divisionId = 'fish-farm';
export const tankClearSchema = z.object({
  eventId: z.string().uuid(),
  expectedBatches: z.array(z.object({
    id: z.string().uuid(), remainingQuantity: z.string().regex(/^\d{1,10}$/)
  })).min(1).max(200),
  reason: z.string().trim().min(3).max(200),
}).strict();

export function canClearFarmTank(role: string) {
  return hasPermission(role, 'farm.manage') && hasPermission(role, 'inventory.adjust');
}

export function sameTankBatches(expected: { id: string; remainingQuantity: string }[], actual: { id: string; remainingQuantity: string }[], count: number) {
  const byId = new Map(expected.map(row => [row.id, row.remainingQuantity]));
  if (!Number.isSafeInteger(count) || count <= 0 || byId.size !== expected.length || actual.length !== byId.size) return false;
  const used = new Set<string>();
  let total = 0;
  for (const row of actual) {
    if (!/^\d{1,10}$/.test(row.remainingQuantity) || Number(row.remainingQuantity) <= 0 || used.has(row.id) || byId.get(row.id) !== row.remainingQuantity) return false;
    used.add(row.id);
    total += Number(row.remainingQuantity);
  }
  return total === count;
}

export async function clearFarmTank(database: Db, session: ClientSession, actor: { id: string; role: string }, tankId: string, draft: z.infer<typeof tankClearSchema>) {
  if (!canClearFarmTank(actor.role)) throw new Error('FARM_CLEAR_FORBIDDEN');
  const events = database.collection('farm_tank_events');
  const payloadHash = createHash('sha256').update(JSON.stringify({ tankId, ...draft })).digest('hex');
  const existing = await events.findOne({ id: draft.eventId }, { session });
  if (existing) {
    if (existing.type !== 'tank.cleared' || existing.createdByUserId !== actor.id || existing.payloadHash !== payloadHash) throw new Error('FARM_CLEAR_CONFLICT');
    return { duplicate: true };
  }
  const tanks = database.collection<{ id: string; divisionId: string; name: string; status: string; currentFishCount: number }>('farm_tanks');
  const tank = await tanks.findOne({ id: tankId, divisionId, status: 'active' }, { session });
  if (!tank) throw new Error('FARM_CLEAR_UNAVAILABLE');
  const batches = database.collection<{ id: string; tankId: string; divisionId: string; status: string; batchCode: string; remainingQuantity: string; updatedAt?: Date; revision?: number; removalEventId?: string }>('fish_batches');
  const filter = { tankId, divisionId, status: 'active' };
  const rows = await batches.find(filter, { session }).limit(201).toArray();
  if (!sameTankBatches(draft.expectedBatches, rows, tank.currentFishCount)) throw new Error('FARM_CLEAR_STALE');
  const now = new Date();
  const updatedTank = await tanks.updateOne({ id: tankId, divisionId, status: 'active', currentFishCount: tank.currentFishCount }, { $set: { currentFishCount: 0, updatedAt: now }, $inc: { revision: 1 } }, { session });
  if (updatedTank.matchedCount !== 1) throw new Error('FARM_CLEAR_STALE');
  const updatedBatches = await batches.updateMany({ ...filter, id: { $in: rows.map(row => row.id) } }, { $set: { status: 'depleted', remainingQuantity: '0', updatedAt: now, removalEventId: draft.eventId }, $inc: { revision: 1 } }, { session });
  if (updatedBatches.matchedCount !== rows.length) throw new Error('FARM_CLEAR_STALE');
  await events.insertOne({
    id: draft.eventId, type: 'tank.cleared', tankId, tankName: tank.name, divisionId, status: tank.status,
    quantity: tank.currentFishCount, reason: draft.reason, notes: `${tank.currentFishCount} fish removed. ${draft.reason}`,
    batches: rows.map(row => ({ id: row.id, batchCode: row.batchCode, quantity: row.remainingQuantity })),
    createdByUserId: actor.id, occurredAt: now, createdAt: now, originMode: 'online', payloadHash,
  }, { session });
  return { duplicate: false };
}
