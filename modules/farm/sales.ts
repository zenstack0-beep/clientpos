import { createHash } from 'node:crypto';
import { Decimal128, type ClientSession, type Db } from 'mongodb';
import { hasPermission } from '@/lib/auth/permissions';
import { money } from '@/lib/financial/decimal';
import type { FarmSaleDraft } from '@/lib/validation/farm-sale';
import { appendJournalEntry } from '@/modules/accounting/ledger';

const farm = 'fish-farm' as const;
export const FARM_SALES_COLLECTION = 'farm_sales';
export const canPostFarmSale = (role: string) => hasPermission(role, 'farm.manage') && hasPermission(role, 'accounting.post');

export class FarmSaleError extends Error {
  constructor(message: string, public status = 409) { super(message); }
}
type SaleLine = { batchId: string; batchCode: string; species: string; tankId: string; tankName: string; quantity: number; unitPrice: string; amount: string };
export type FarmSale = {
  _id: string; divisionId: typeof farm; paymentMethod: FarmSaleDraft['paymentMethod']; reference: string;
  lines: SaleLine[]; total: Decimal128; occurredAt: Date; createdBy: string; payloadHash: string;
};
type Batch = { id: string; divisionId: string; status: string; remainingQuantity: string; tankId?: string; batchCode: string; species: string };
type Tank = { id: string; divisionId: string; status: string; currentFishCount: number; name: string };

const payloadHash = (draft: FarmSaleDraft) => createHash('sha256').update(JSON.stringify(draft)).digest('hex');
const validCount = (value: number) => Number.isSafeInteger(value) && value >= 0;
const summary = (sale: FarmSale, duplicate: boolean) => ({
  id: sale._id, total: sale.total.toString(), occurredAt: sale.occurredAt.toISOString(), duplicate
});

export async function recordFarmSale(db: Db, session: ClientSession, actor: { id: string; role: string }, draft: FarmSaleDraft, now = new Date()) {
  if (!canPostFarmSale(actor.role)) throw new FarmSaleError('Only owners and managers can record Farm sales.', 403);
  const sales = db.collection<FarmSale>(FARM_SALES_COLLECTION);
  const hash = payloadHash(draft);
  const prior = await sales.findOne({ _id: draft.saleId, divisionId: farm }, { session });
  if (prior) {
    if (prior.createdBy !== actor.id || prior.payloadHash !== hash) throw new FarmSaleError('This sale ID was already used for different details. Check Farm sales history before trying again.');
    return summary(prior, true);
  }

  const batches = db.collection<Batch>('fish_batches');
  const tanks = db.collection<Tank>('farm_tanks');
  const lines: SaleLine[] = [];
  for (const line of draft.lines) {
    const batch = await batches.findOne({ id: line.batchId, divisionId: farm, status: 'active' }, { session });
    if (!batch?.tankId) throw new FarmSaleError('Choose an active Farm batch linked to a Farm tank or pond.');
    const quantity = /^\d+$/.test(batch.remainingQuantity) ? Number(batch.remainingQuantity) : NaN;
    const tank = await tanks.findOne({ id: batch.tankId, divisionId: farm, status: 'active' }, { session });
    if (!tank || !validCount(tank.currentFishCount)) throw new FarmSaleError('The selected Farm tank or pond is unavailable.');
    if (!validCount(quantity) || quantity < line.quantity || tank.currentFishCount < line.quantity) {
      throw new FarmSaleError('Not enough fish are available in batch ' + batch.batchCode + ' and its Farm tank.');
    }

    const remaining = quantity - line.quantity;
    const changedBatch = await batches.updateOne(
      { id: batch.id, divisionId: farm, tankId: tank.id, status: 'active', remainingQuantity: batch.remainingQuantity },
      { $set: { remainingQuantity: String(remaining), status: remaining === 0 ? 'depleted' : 'active', updatedAt: now }, $inc: { revision: 1 } }, { session }
    );
    const changedTank = await tanks.updateOne(
      { id: tank.id, divisionId: farm, status: 'active', currentFishCount: tank.currentFishCount },
      { $inc: { currentFishCount: -line.quantity, revision: 1 }, $set: { updatedAt: now } }, { session }
    );
    if (changedBatch.matchedCount !== 1 || changedTank.matchedCount !== 1) {
      throw new FarmSaleError('Farm stock changed while this sale was being saved. Check the available quantities.');
    }
    lines.push({ ...line, batchCode: batch.batchCode, species: batch.species, tankId: tank.id, tankName: tank.name,
      amount: money(money(line.unitPrice).times(line.quantity)).toFixed(2) });
    const eventId = 'farm-sale:' + draft.saleId + ':' + batch.id;
    await db.collection('farm_events').insertOne({
      id: eventId, type: 'sale', divisionId: farm, batchId: batch.id, tankId: tank.id, quantity: String(line.quantity),
      reason: 'Direct Farm sale', saleId: draft.saleId, occurredAt: now, createdByUserId: actor.id, originMode: 'online', createdAt: now
    }, { session });
  }

  const total = lines.reduce((sum, row) => sum.plus(row.amount), money('0')).toFixed(2);
  const sale: FarmSale = { _id: draft.saleId, divisionId: farm, paymentMethod: draft.paymentMethod,
    reference: draft.reference, lines, total: Decimal128.fromString(total), occurredAt: now, createdBy: actor.id, payloadHash: hash };
  await sales.insertOne(sale, { session });
  // Biological batches currently track fish counts, not capitalized book costs. Existing Farm operating costs stay in the profit report.
  const journal = await appendJournalEntry(db, session, {
    transactionId: 'farm-sale:' + sale._id, divisionId: farm, occurredAt: now, description: 'Direct Farm sale ' + sale._id,
    lines: [
      { accountId: draft.paymentMethod === 'cash' ? 'account-1000' : 'account-1010', debit: total, credit: '0.00', divisionId: farm,
        memo: draft.paymentMethod === 'cash' ? 'Farm cash received outside tills' : 'Farm bank transfer received' },
      { accountId: 'account-4000', debit: '0.00', credit: total, divisionId: farm, memo: 'Direct Farm fish sales' }
    ]
  });
  if (!journal.inserted) throw new FarmSaleError('A posting already uses this sale ID. No stock was changed.');
  return summary(sale, false);
}
