import { createHash } from 'node:crypto';
import type { ClientSession, Db } from 'mongodb';
import { storedFarmSellingUnitPrice } from '@/lib/validation/farm-price';
import { speciesKey, type FarmFishOption, type VisitFishAudit, type VisitFishEntry, type VisitFishMovement, type VisitFishPlacementPurpose, type VisitFishRemovalKind } from './visit-fish';

const farm = 'fish-farm';
type SiteScope = { serviceLocationId: string; customerId: string };
type Batch = { id: string; divisionId: string; batchCode: string; species: string; tankId?: string; status: string; remainingQuantity: string; sellingUnitPrice?: string };
type Tank = { id: string; divisionId: string; name: string; status: string; currentFishCount: number };
type Holding = SiteScope & { _id: string; sourceBatchId: string; sourceBatchCode: string; species: string; quantity: number; updatedAt: Date };
type Movement = SiteScope & {
  _id: string; jobId: string; operationId: string; action: 'placed' | 'removed'; holdingId: string; sourceBatchId: string; sourceBatchCode: string;
  sourceTankId?: string; species: string; quantity: number; unitSellingPriceAtPlacement?: string; purpose?: VisitFishPlacementPurpose; kind?: VisitFishRemovalKind; note?: string; reason?: string; actorId: string; occurredAt: Date;
};
type Operation = SiteScope & { _id: string; jobId: string; actorId: string; hash: string; occurredAt: Date };

const digest = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const holdings = (db: Db) => db.collection<Holding>('service_site_fish_holdings');
const movements = (db: Db) => db.collection<Movement>('service_site_fish_movements');
const operations = (db: Db) => db.collection<Operation>('service_site_fish_operations');
const batches = (db: Db) => db.collection<Batch>('fish_batches');
const tanks = (db: Db) => db.collection<Tank>('farm_tanks');

export class VisitFishStockConflict extends Error {}

function integer(value: string | number): number {
  if (typeof value === 'string' && !/^\d+$/.test(value)) return 0;
  const number = Number(value);
  return Number.isSafeInteger(number) && number > 0 ? number : 0;
}

export async function farmFishOptions(db: Db, session?: ClientSession): Promise<FarmFishOption[]> {
  // Filter out unlinked, inactive, and physically empty tanks before returning authorized choices.
  return batches(db).aggregate<FarmFishOption>([
    { $match: { divisionId: farm, status: 'active', tankId: { $type: 'string', $ne: '' }, remainingQuantity: { $regex: '^0*[1-9][0-9]*$' } } },
    { $lookup: { from: 'farm_tanks', localField: 'tankId', foreignField: 'id', as: 'sourceTank' } },
    { $unwind: '$sourceTank' },
    { $match: { 'sourceTank.divisionId': farm, 'sourceTank.status': 'active', 'sourceTank.currentFishCount': { $gt: 0 } } },
    { $project: { _id: 0, id: 1, batchCode: 1, species: 1, tankName: '$sourceTank.name',
      available: { $min: [{ $convert: { input: '$remainingQuantity', to: 'double', onError: 0, onNull: 0 } }, '$sourceTank.currentFishCount'] } } },
    { $match: { available: { $gt: 0, $lte: Number.MAX_SAFE_INTEGER } } },
    { $sort: { species: 1, batchCode: 1, id: 1 } },
    { $limit: 1000 }
  ], { session }).toArray().then(rows => rows.filter(row => Number.isSafeInteger(row.available) && speciesKey(row.species)));
}

export async function siteFishOptions(db: Db, scope: SiteScope, session?: ClientSession) {
  const rows = await holdings(db).find({ ...scope, quantity: { $gt: 0 } }, { session, sort: { species: 1, sourceBatchCode: 1 } }).toArray();
  return rows.map(row => ({ id: row._id, species: row.species, quantity: row.quantity, sourceBatchCode: row.sourceBatchCode }));
}

export async function visitFishAudit(db: Db, scope: SiteScope, jobId: string, session?: ClientSession): Promise<VisitFishAudit[]> {
  const rows = await movements(db).find({ ...scope, jobId }, { session, sort: { occurredAt: -1, _id: 1 }, limit: 150 }).toArray();
  return rows.map(row => ({
    id: row._id, action: row.action, species: row.species, quantity: row.quantity, sourceBatchCode: row.sourceBatchCode,
    ...(row.purpose ? { purpose: row.purpose } : {}), ...(row.kind ? { kind: row.kind } : {}),
    ...(row.note ? { note: row.note } : {}), ...(row.reason ? { reason: row.reason } : {}), occurredAt: row.occurredAt.toISOString()
  }));
}

export async function checkVisitFishReplay(db: Db, session: ClientSession, scope: SiteScope, jobId: string, actorId: string, command: VisitFishMovement) {
  const saved = await operations(db).findOne({ _id: command.operationId }, { session });
  if (!saved) return false;
  if (saved.jobId !== jobId || saved.actorId !== actorId || saved.customerId !== scope.customerId ||
      saved.serviceLocationId !== scope.serviceLocationId || saved.hash !== digest(command)) {
    throw new VisitFishStockConflict('That operation ID was already used for a different stock change. Reload before retrying.');
  }
  return true;
}

export async function saveVisitFishMovement(db: Db, session: ClientSession, scope: SiteScope, jobId: string, actorId: string, command: VisitFishMovement, previous: VisitFishEntry[], next: VisitFishEntry[]) {
  if (new Set(command.placements.map(row => row.batchId)).size !== command.placements.length) {
    throw new VisitFishStockConflict('Use a single placement row per farm batch.');
  }
  if (new Set(command.removals.map(row => row.holdingId)).size !== command.removals.length) {
    throw new VisitFishStockConflict('Use a single removal row per site holding.');
  }
  const past = new Set(previous.map(row => speciesKey(row.species)));
  const following = new Set(next.map(row => speciesKey(row.species)));
  const deposited = new Map<string, VisitFishEntry>();
  const now = new Date();
  for (const [index, row] of command.removals.entries()) {
    const holding = await holdings(db).findOne({ _id: row.holdingId, ...scope }, { session });
    if (!holding || integer(holding.quantity) < row.quantity) throw new VisitFishStockConflict('Not enough fish in the selected holding at this site.');
    const updated = await holdings(db).updateOne({ _id: holding._id, ...scope, quantity: holding.quantity },
      { $inc: { quantity: -row.quantity }, $set: { updatedAt: now } }, { session });
    if (updated.matchedCount !== 1) throw new VisitFishStockConflict('Site stock has changed. Reload and try again.');
    await movements(db).insertOne({ ...scope, _id: `${command.operationId}:removed:${index}`, jobId, operationId: command.operationId, action: 'removed',
      holdingId: holding._id, sourceBatchId: holding.sourceBatchId, sourceBatchCode: holding.sourceBatchCode, species: holding.species, quantity: row.quantity,
      kind: row.kind || 'other', reason: row.reason, actorId, occurredAt: now }, { session });
  }
  for (const [index, row] of command.placements.entries()) {
    const batch = await batches(db).findOne({ id: row.batchId, divisionId: farm, status: 'active' }, { session });
    if (!batch?.tankId || integer(batch.remainingQuantity) < row.quantity || !speciesKey(batch.species)) {
      throw new VisitFishStockConflict('The selected farm batch is unavailable, unlinked, or has insufficient stock.');
    }
    const key = speciesKey(batch.species);
    const purpose = row.purpose || 'rotation';
    if (purpose !== 'rotation' && !row.note?.trim()) throw new VisitFishStockConflict('Record why these fish are being replaced or requested.');
    if (purpose === 'rotation' && past.has(key)) throw new VisitFishStockConflict(`${batch.species} was recorded on the last visit with fish. Choose another species.`);
    if (purpose === 'rotation' && following.has(key)) throw new VisitFishStockConflict(`${batch.species} is already recorded on the next visit with fish. Choose another species.`);
    const tank = await tanks(db).findOne({ id: batch.tankId, divisionId: farm, status: 'active' }, { session });
    if (!tank || integer(tank.currentFishCount) < row.quantity) throw new VisitFishStockConflict('The source farm tank is inactive or has insufficient stock.');
    const remaining = integer(batch.remainingQuantity) - row.quantity;
    const batchUpdate = await batches(db).updateOne(
      { id: batch.id, divisionId: farm, tankId: batch.tankId, status: 'active', remainingQuantity: batch.remainingQuantity },
      { $set: { remainingQuantity: String(remaining), status: remaining === 0 ? 'depleted' : 'active', updatedAt: now }, $inc: { revision: 1 } }, { session }
    );
    if (batchUpdate.matchedCount !== 1) throw new VisitFishStockConflict('Farm batch stock changed. Reload and try again.');
    const tankUpdate = await tanks(db).updateOne(
      { id: tank.id, divisionId: farm, status: 'active', currentFishCount: tank.currentFishCount },
      { $inc: { currentFishCount: -row.quantity, revision: 1 }, $set: { updatedAt: now } }, { session }
    );
    if (tankUpdate.matchedCount !== 1) throw new VisitFishStockConflict('Farm tank stock changed. Reload and try again.');
    const holdingId = digest([scope.customerId, scope.serviceLocationId, batch.id]);
    const siteHolding = await holdings(db).findOne({ _id: holdingId, ...scope }, { session });
    if ((siteHolding?.quantity || 0) + row.quantity > Number.MAX_SAFE_INTEGER) throw new VisitFishStockConflict('The site holding would exceed its supported quantity.');
    await holdings(db).updateOne({ _id: holdingId, ...scope },
      { $setOnInsert: { ...scope, sourceBatchId: batch.id, sourceBatchCode: batch.batchCode, species: batch.species },
        $inc: { quantity: row.quantity }, $set: { updatedAt: now } }, { session, upsert: true });
    const eventId = `${command.operationId}:placed:${index}`;
    const unitSellingPriceAtPlacement = storedFarmSellingUnitPrice(batch.sellingUnitPrice);
    await movements(db).insertOne({ ...scope, _id: eventId, jobId, operationId: command.operationId, action: 'placed',
      holdingId, sourceBatchId: batch.id, sourceBatchCode: batch.batchCode, sourceTankId: tank.id, species: batch.species, quantity: row.quantity,
      ...(unitSellingPriceAtPlacement !== undefined ? { unitSellingPriceAtPlacement } : {}),
      purpose, ...(row.note ? { note: row.note } : {}), actorId, occurredAt: now }, { session });
    await db.collection('farm_events').insertOne({
      id: eventId, type: 'service-placement', divisionId: farm, batchId: batch.id, tankId: tank.id, quantity: String(row.quantity),
      reason: purpose === 'replacement' ? 'Issued for aquarium service replacement' : purpose === 'customer_request' ? 'Issued for aquarium service customer request' : 'Issued to aquarium service', occurredAt: now, createdByUserId: actorId, originMode: 'online', createdAt: now
    }, { session });
    const existing = deposited.get(key);
    deposited.set(key, { species: existing?.species || batch.species, quantity: (existing?.quantity || 0) + row.quantity });
  }
  await operations(db).insertOne({ ...scope, _id: command.operationId, jobId, actorId, hash: digest(command), occurredAt: now }, { session });
  return [...deposited.values()];
}
