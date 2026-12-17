import { createHash } from 'node:crypto';
import { Decimal128, type ClientSession, type Db } from 'mongodb';
import { hasPermission } from '@/lib/auth/permissions';
import { decimal, money } from '@/lib/financial/decimal';
import type { FarmSaleDraft } from '@/lib/validation/farm-sale';
import { applyChequeClearingMigration, chequeClearingAccountId } from '@/migrations/0025-cheque-clearing-account';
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
  id?: string; customerId?: string; customerName?: string; dueAmount?: Decimal128; createdAt?: Date;
  paymentStatus?: 'recorded' | 'unverified' | 'credit';
  lines: SaleLine[]; total: Decimal128; occurredAt: Date; createdBy: string; payloadHash: string;
};
type Batch = { id: string; divisionId: string; status: string; remainingQuantity: string; tankId?: string; batchCode: string; species: string };
type Tank = { id: string; divisionId: string; status: string; currentFishCount: number; name: string };

const payloadHash = (draft: FarmSaleDraft) => createHash('sha256').update(JSON.stringify(draft)).digest('hex');
const validCount = (value: number) => Number.isSafeInteger(value) && value >= 0;
const summary = (sale: FarmSale, duplicate: boolean) => ({
  id: sale._id, total: sale.total.toString(), dueAmount: sale.dueAmount?.toString() ?? '0.00', paymentMethod: sale.paymentMethod,
  paymentStatus: sale.paymentStatus ?? (sale.paymentMethod === 'cash' ? 'recorded' : 'unverified'),
  occurredAt: sale.occurredAt.toISOString(), duplicate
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

  const customer = draft.customerId ? await db.collection<{ id: string; name: string; creditLimit?: Decimal128 }>('customers')
    .findOne({ id: draft.customerId, active: true }, { session, projection: { _id: 0, id: 1, name: 1, creditLimit: 1 } }) : null;
  if ((draft.customerId || draft.paymentMethod === 'credit') && !customer) throw new FarmSaleError('Select an active Farm customer to continue.');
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
  if (draft.paymentMethod === 'credit' && customer) {
    const balances = db.collection<{ customerId: string; balance?: Decimal128 }>('customer_balances');
    const current = await balances.findOne({ customerId: customer.id }, { session });
    const available = decimal(customer.creditLimit?.toString() ?? '0').minus(decimal(current?.balance?.toString() ?? '0'));
    if (money(total).gt(available)) throw new FarmSaleError('This sale exceeds the customer credit limit.');
    // The shared customer balance serializes competing credit sales and receipts
    // with the MongoDB transaction's write-conflict retry.
    await balances.updateOne({ customerId: customer.id }, {
      $setOnInsert: { customerId: customer.id, createdAt: now },
      $inc: { balance: Decimal128.fromString(total) }, $set: { updatedAt: now }
    }, { upsert: true, session });
  }
  if (draft.paymentMethod === 'cheque') await applyChequeClearingMigration(db, session, now);
  const tenders = {
    cash: { accountId: 'account-1000', status: 'recorded', memo: 'Farm cash received outside tills' },
    bank_transfer: { accountId: 'account-1010', status: 'unverified', memo: 'Farm bank transfer received' },
    cheque: { accountId: chequeClearingAccountId, status: 'unverified', memo: 'Farm cheque declared, not cleared' },
    credit: { accountId: 'account-1100', status: 'credit', memo: 'Farm customer receivable' }
  } as const;
  const tender = tenders[draft.paymentMethod];
  const sale: FarmSale = { _id: draft.saleId, id: draft.saleId, divisionId: farm, paymentMethod: draft.paymentMethod, paymentStatus: tender.status,
    ...(customer && { customerId: customer.id, customerName: customer.name }),
    reference: draft.reference, lines, total: Decimal128.fromString(total),
    dueAmount: Decimal128.fromString(draft.paymentMethod === 'credit' ? total : '0.00'),
    occurredAt: now, createdAt: now, createdBy: actor.id, payloadHash: hash };
  await sales.insertOne(sale, { session });
  // Biological batches currently track fish counts, not capitalized book costs. Existing Farm operating costs stay in the profit report.
  const journal = await appendJournalEntry(db, session, {
    transactionId: 'farm-sale:' + sale._id, divisionId: farm, occurredAt: now, description: 'Direct Farm sale ' + sale._id,
    lines: [
      { accountId: tender.accountId, debit: total, credit: '0.00', divisionId: farm, memo: tender.memo },
      { accountId: 'account-4000', debit: '0.00', credit: total, divisionId: farm, memo: 'Direct Farm fish sales' }
    ]
  });
  if (!journal.inserted) throw new FarmSaleError('A posting already uses this sale ID. No stock was changed.');
  return summary(sale, false);
}
