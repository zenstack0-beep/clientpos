import { createHash, randomUUID } from 'node:crypto';
import Decimal from 'decimal.js';
import { Decimal128, type ClientSession, type Db } from 'mongodb';
import { hasPermission } from '@/lib/auth/permissions';
import { decimal, money, quantity } from '@/lib/financial/decimal';
import { appendJournalEntry } from '@/modules/accounting/ledger';
import { ensureInventoryAdjustmentGainAccount } from '@/migrations/0007-inventory-adjustments';
import { adjustInventory } from './movements';
import type { AdjustmentDraft } from '@/lib/validation/adjustment';

type Actor = { id: string; role: string };
type StockBalance = {
  _id: string; productId: string; locationId: string; onHand: Decimal128; reserved?: Decimal128; offlineAllocated?: Decimal128;
  weightedAverageCost?: Decimal128; stockValue?: Decimal128; revision?: number; createdAt?: Date; updatedAt?: Date;
};
type ExistingAdjustment = { id: string; adjustmentNumber: string; payloadHash: string; createdByUserId: string; quantityDelta?: Decimal128; totalCost?: Decimal128 };

const amountText = (value: unknown) => value && typeof value === 'object' && 'toString' in value ? String(value) : String(value ?? '0');
const requestHash = (draft: AdjustmentDraft) => createHash('sha256').update(JSON.stringify(draft)).digest('hex');

export async function adjustStockInTransaction(database: Db, session: ClientSession, actor: Actor, draft: AdjustmentDraft) {
  if (!hasPermission(actor.role, 'inventory.adjust')) throw new Error('ADJUSTMENT_NOT_AUTHORIZED');
  const adjustments = database.collection<ExistingAdjustment & Record<string, unknown>>('inventory_adjustments');
  const payloadHash = requestHash(draft);
  const duplicate = await adjustments.findOne({ id: draft.adjustmentId }, { session });
  if (duplicate) {
    if (duplicate.createdByUserId !== actor.id || duplicate.payloadHash !== payloadHash) throw new Error('ADJUSTMENT_ID_CONFLICT');
    return { adjustmentId: duplicate.id, adjustmentNumber: duplicate.adjustmentNumber, quantityDelta: amountText(duplicate.quantityDelta), totalCost: amountText(duplicate.totalCost), duplicate: true };
  }

  const division = await database.collection('divisions').findOne({ id: draft.divisionId, active: true }, { session, projection: { _id: 0, id: 1 } });
  if (!division) throw new Error('DIVISION_UNAVAILABLE');
  const location = await database.collection<{ id: string; name: string; active: boolean; divisionIds: string[] }>('inventory_locations').findOne({ id: draft.locationId, active: true, divisionIds: draft.divisionId }, { session, projection: { _id: 0, id: 1, name: 1 } });
  if (!location) throw new Error('LOCATION_UNAVAILABLE');
  const product = await database.collection<{ id: string; name: string; sku: string; unitId: string; trackStock: boolean; active: boolean }>('products').findOne({ id: draft.productId, active: true, trackStock: true }, { session, projection: { _id: 0, id: 1, name: 1, sku: 1, unitId: 1 } });
  if (!product) throw new Error('PRODUCT_UNAVAILABLE');
  const config = await database.collection<{ _id: string; units: Array<{ id: string; precision: number }> }>('catalog_config').findOne({ _id: 'main' }, { session, projection: { units: 1 } });
  const unit = config?.units.find(item => item.id === product.unitId);
  if (!unit) throw new Error('PRODUCT_UNIT_UNAVAILABLE');
  let delta: Decimal;
  try { delta = quantity(draft.quantityDelta, unit.precision); }
  catch { throw new Error('INVALID_ADJUSTMENT_QUANTITY'); }
  if (delta.isZero() || delta.decimalPlaces() > unit.precision) throw new Error('INVALID_ADJUSTMENT_QUANTITY');

  const now = new Date(), occurredAt = new Date(draft.occurredAt || now), stockId = `${product.id}|${draft.locationId}`;
  const balances = database.collection<StockBalance>('stock_balances');
  const current = await balances.findOne({ _id: stockId }, { session });
  const onHand = decimal(amountText(current?.onHand));
  if (delta.isNegative()) {
    const available = onHand.minus(amountText(current?.reserved)).minus(amountText(current?.offlineAllocated));
    if (available.lt(delta.abs())) throw new Error('INSUFFICIENT_STOCK');
  }
  const averageUnitCost = amountText(current?.weightedAverageCost);
  const changed = adjustInventory({
    operationId: draft.adjustmentId, adjustmentId: draft.adjustmentId, productId: product.id,
    divisionId: draft.divisionId, locationId: draft.locationId,
    quantityDelta: delta.toFixed(unit.precision), unitCost: draft.unitCost,
    occurredAt: occurredAt.toISOString()
  }, { quantity: onHand.toFixed(unit.precision), averageUnitCost }, unit.precision);
  const nextValue = money(decimal(changed.balance.quantity).times(changed.balance.averageUnitCost));

  const nextBalance: StockBalance = {
    _id: stockId, productId: product.id, locationId: draft.locationId,
    onHand: Decimal128.fromString(changed.balance.quantity), reserved: current?.reserved || Decimal128.fromString('0'),
    offlineAllocated: current?.offlineAllocated || Decimal128.fromString('0'),
    weightedAverageCost: Decimal128.fromString(changed.balance.averageUnitCost), stockValue: Decimal128.fromString(nextValue.toFixed(2)),
    revision: Number(current?.revision || 0) + 1, createdAt: current?.createdAt || now, updatedAt: now
  };
  await balances.replaceOne({ _id: stockId }, nextBalance, { upsert: true, session });

  const movement = changed.movement;
  await database.collection('inventory_movements').insertOne({
    id: randomUUID(), operationId: draft.adjustmentId, lineId: 'adjustment', productId: product.id,
    divisionId: draft.divisionId, locationId: draft.locationId, kind: 'adjustment',
    quantityDelta: Decimal128.fromString(movement.quantityDelta), unitCost: Decimal128.fromString(movement.unitCost),
    totalCost: Decimal128.fromString(movement.totalCost), sourceType: 'inventory-adjustment', sourceId: draft.adjustmentId,
    reason: draft.reason, occurredAt, createdAt: now
  }, { session });

  const adjustmentYear = occurredAt.getUTCFullYear();
  const counterId = `inventory-adjustments-${adjustmentYear}`;
  const counters = database.collection<{ _id: string; value: number }>('document_counters');
  await counters.updateOne({ _id: counterId }, { $inc: { value: 1 }, $setOnInsert: { createdAt: now } }, { upsert: true, session });
  const counter = await counters.findOne({ _id: counterId }, { session });
  if (!counter) throw new Error('ADJUSTMENT_NUMBER_UNAVAILABLE');
  const adjustmentNumber = `BWA-${adjustmentYear}-${String(counter.value).padStart(6, '0')}`;
  const increases = delta.isPositive();
  await adjustments.insertOne({
    id: draft.adjustmentId, adjustmentNumber, payloadHash, divisionId: draft.divisionId,
    locationId: location.id, locationName: location.name, productId: product.id, productName: product.name,
    sku: product.sku, unitId: product.unitId, quantityDelta: Decimal128.fromString(changed.quantityDelta),
    unitCost: Decimal128.fromString(movement.unitCost), totalCost: Decimal128.fromString(changed.totalCost),
    reason: draft.reason, notes: draft.notes, status: 'completed', originMode: draft.originMode,
    createdByUserId: actor.id, occurredAt, createdAt: now
  }, { session });

  const value = money(changed.totalCost);
  if (value.gt(0)) {
    // Workspaces initialized before migration 0007 may lack this system
    // account. Create it atomically with the authorized stock posting.
    if (increases) await ensureInventoryAdjustmentGainAccount(database, session, now);
    await appendJournalEntry(database, session, {
      transactionId: draft.adjustmentId, divisionId: draft.divisionId, occurredAt,
      description: `${increases ? 'Inventory gain' : 'Inventory shrinkage'} ${adjustmentNumber}`,
      lines: increases
        ? [
            { accountId: 'account-1200', debit: value.toFixed(2), credit: '0.00', divisionId: draft.divisionId, memo: 'Inventory found or count increase' },
            { accountId: 'account-4200', debit: '0.00', credit: value.toFixed(2), divisionId: draft.divisionId, memo: 'Inventory adjustment gain' }
          ]
        : [
            { accountId: 'account-6100', debit: value.toFixed(2), credit: '0.00', divisionId: draft.divisionId, memo: 'Inventory loss or count decrease' },
            { accountId: 'account-1200', debit: '0.00', credit: value.toFixed(2), divisionId: draft.divisionId, memo: 'Inventory reduction' }
          ]
    });
  }
  return { adjustmentId: draft.adjustmentId, adjustmentNumber, quantityDelta: changed.quantityDelta, totalCost: changed.totalCost, duplicate: false };
}
