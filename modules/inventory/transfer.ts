import { createHash, randomUUID } from 'node:crypto';
import { Decimal128, type ClientSession, type Db } from 'mongodb';
import { hasPermission } from '@/lib/auth/permissions';
import { decimal, money, quantity } from '@/lib/financial/decimal';
import { appendJournalEntry } from '@/modules/accounting/ledger';
import { transferStock } from './movements';
import type { TransferCommand, TransferDraft } from '@/lib/validation/transfer';

type TransferActor = { id: string; role: string };
type StockBalance = {
  _id: string; productId: string; locationId: string; onHand: Decimal128; reserved?: Decimal128; offlineAllocated?: Decimal128;
  weightedAverageCost?: Decimal128; stockValue?: Decimal128; revision?: number; createdAt?: Date; updatedAt?: Date;
};
type ExistingTransfer = { id: string; transferNumber: string; payloadHash: string; createdByUserId: string; quantity?: Decimal128; totalCost?: Decimal128 };

const amountText = (value: unknown) => value && typeof value === 'object' && 'toString' in value ? String(value) : String(value ?? '0.00');
const requestHash = (draft: TransferDraft) => createHash('sha256').update(JSON.stringify(draft)).digest('hex');
function transferQuantityForUnit(value: string, precision: number) {
  try { return quantity(value, precision); }
  catch { throw new Error('INVALID_TRANSFER_QUANTITY'); }
}

export async function transferStockInTransaction(database: Db, session: ClientSession, actor: TransferActor, draft: TransferDraft, batch?: { id: string; fingerprint: string; number?: string }) {
  if (!hasPermission(actor.role, 'inventory.transfer')) throw new Error('TRANSFER_NOT_AUTHORIZED');
  const transfers = database.collection<ExistingTransfer & Record<string, unknown>>('inventory_transfers');
  const payloadHash = batch ? createHash('sha256').update(requestHash(draft)).update(batch.fingerprint).digest('hex') : requestHash(draft);
  const duplicate = await transfers.findOne({ id: draft.transferId }, { session });
  if (duplicate) {
    if (duplicate.createdByUserId !== actor.id || duplicate.payloadHash !== payloadHash) throw new Error('TRANSFER_ID_CONFLICT');
    return { transferId: duplicate.id, transferNumber: duplicate.transferNumber, quantity: amountText(duplicate.quantity), totalCost: amountText(duplicate.totalCost), duplicate: true };
  }
  if (draft.sourceLocationId === draft.destinationLocationId) throw new Error('TRANSFER_LOCATIONS_MUST_DIFFER');
  const destinationDivisionId = draft.destinationDivisionId ?? draft.divisionId;
  const divisionIds = [...new Set([draft.divisionId, destinationDivisionId])];
  const divisions = await database.collection('divisions').countDocuments({ id: { $in: divisionIds }, active: true }, { session });
  if (divisions !== divisionIds.length) throw new Error('DIVISION_UNAVAILABLE');
  const locations = await database.collection<{ id: string; name: string; active: boolean; divisionIds: string[] }>('inventory_locations').find({ id: { $in: [draft.sourceLocationId, draft.destinationLocationId] }, active: true }, { session, projection: { _id: 0, id: 1, name: 1, active: 1, divisionIds: 1 } }).toArray();
  const sourceLocation = locations.find(location => location.id === draft.sourceLocationId && location.divisionIds.includes(draft.divisionId));
  const destinationLocation = locations.find(location => location.id === draft.destinationLocationId && location.divisionIds.includes(destinationDivisionId));
  if (!sourceLocation || !destinationLocation) throw new Error('LOCATION_UNAVAILABLE');
  const product = await database.collection<{ id: string; name: string; sku: string; unitId: string; trackStock: boolean; active: boolean }>('products').findOne({ id: draft.productId, active: true, trackStock: true }, { session, projection: { _id: 0, id: 1, name: 1, sku: 1, unitId: 1, trackStock: 1, active: 1 } });
  if (!product) throw new Error('PRODUCT_UNAVAILABLE');
  const config = await database.collection<{ _id: string; units: Array<{ id: string; precision: number }> }>('catalog_config').findOne({ _id: 'main' }, { session, projection: { units: 1 } });
  const unit = config?.units.find(item => item.id === product.unitId);
  if (!unit) throw new Error('PRODUCT_UNIT_UNAVAILABLE');
  const transferQuantity = transferQuantityForUnit(draft.quantity, unit.precision);
  if (transferQuantity.lte(0)) throw new Error('INVALID_TRANSFER_QUANTITY');

  const now = new Date(), occurredAt = new Date(draft.occurredAt || now), sourceId = `${product.id}|${draft.sourceLocationId}`, destinationId = `${product.id}|${draft.destinationLocationId}`;
  const balances = database.collection<StockBalance>('stock_balances');
  const source = await balances.findOne({ _id: sourceId }, { session });
  const destination = await balances.findOne({ _id: destinationId }, { session });
  if (!source) throw new Error('INSUFFICIENT_STOCK');
  const available = decimal(amountText(source.onHand)).minus(amountText(source.reserved)).minus(amountText(source.offlineAllocated));
  if (available.lt(transferQuantity)) throw new Error('INSUFFICIENT_STOCK');

  const sourceAverage = amountText(source.weightedAverageCost);
  const moved = transferStock({
    operationId: draft.transferId, transferId: draft.transferId, productId: product.id, divisionId: draft.divisionId,
    sourceLocationId: draft.sourceLocationId, destinationLocationId: draft.destinationLocationId,
    quantity: transferQuantity.toFixed(unit.precision), occurredAt: occurredAt.toISOString()
  }, { quantity: amountText(source.onHand), averageUnitCost: sourceAverage }, {
    quantity: amountText(destination?.onHand), averageUnitCost: amountText(destination?.weightedAverageCost)
  });

  const transferValue = decimal(moved.movements[0].totalCost);
  const sourceValueBefore = source.stockValue ? decimal(amountText(source.stockValue)) : money(decimal(amountText(source.onHand)).times(sourceAverage));
  if (sourceValueBefore.lt(transferValue)) throw new Error('STOCK_VALUE_RECONCILIATION_REQUIRED');
  const destinationValueBefore = destination?.stockValue ? decimal(amountText(destination.stockValue)) : money(decimal(amountText(destination?.onHand)).times(amountText(destination?.weightedAverageCost)));
  const nextSourceValue = money(sourceValueBefore.minus(transferValue));
  const nextDestinationValue = money(destinationValueBefore.plus(transferValue));
  const nextSource: StockBalance = {
    ...source, onHand: Decimal128.fromString(moved.source.quantity), weightedAverageCost: Decimal128.fromString(moved.source.averageUnitCost),
    stockValue: Decimal128.fromString(nextSourceValue.toFixed(2)), revision: Number(source.revision || 0) + 1, updatedAt: now
  };
  await balances.replaceOne({ _id: sourceId }, nextSource, { session });
  const nextDestination: StockBalance = {
    _id: destinationId, productId: product.id, locationId: draft.destinationLocationId,
    onHand: Decimal128.fromString(moved.destination.quantity), reserved: destination?.reserved || Decimal128.fromString('0'),
    offlineAllocated: destination?.offlineAllocated || Decimal128.fromString('0'),
    weightedAverageCost: Decimal128.fromString(moved.destination.averageUnitCost), stockValue: Decimal128.fromString(nextDestinationValue.toFixed(2)),
    revision: Number(destination?.revision || 0) + 1, createdAt: destination?.createdAt || now, updatedAt: now
  };
  await balances.replaceOne({ _id: destinationId }, nextDestination, { upsert: true, session });

  for (const movement of moved.movements) {
    const side = movement.kind === 'transfer-out' ? 'out' : 'in';
    await database.collection('inventory_movements').insertOne({
      id: randomUUID(), operationId: draft.transferId, lineId: `0:${side}`, productId: product.id,
      divisionId: side === 'out' ? draft.divisionId : destinationDivisionId, locationId: movement.locationId, kind: movement.kind,
      quantityDelta: Decimal128.fromString(movement.quantityDelta), unitCost: Decimal128.fromString(movement.unitCost),
      totalCost: Decimal128.fromString(movement.totalCost), transferId: draft.transferId,
      sourceType: 'inventory-transfer', sourceId: draft.transferId, occurredAt, createdAt: now
    }, { session });
  }

  const counterId = `inventory-transfers-${occurredAt.getUTCFullYear()}`;
  const counters = database.collection<{ _id: string; value: number }>('document_counters');
  await counters.updateOne({ _id: counterId }, { $inc: { value: 1 }, $setOnInsert: { createdAt: now } }, { upsert: true, session });
  const counter = await counters.findOne({ _id: counterId }, { session });
  if (!counter) throw new Error('TRANSFER_NUMBER_UNAVAILABLE');
  const transferNumber = `BWT-${occurredAt.getUTCFullYear()}-${String(counter.value).padStart(6, '0')}`;
  if (destinationDivisionId !== draft.divisionId && transferValue.gt(0)) {
    const value = transferValue.toFixed(2);
    await appendJournalEntry(database, session, { transactionId: draft.transferId, divisionId: draft.divisionId, occurredAt, description: `Stock transfer ${transferNumber}`, lines: [
      { accountId: 'account-1200', debit: '0.00', credit: value, divisionId: draft.divisionId, memo: 'Stock transferred out' },
      { accountId: 'account-1200', debit: value, credit: '0.00', divisionId: destinationDivisionId, memo: 'Stock transferred in' }
    ] });
  }
  await transfers.insertOne({
    id: draft.transferId, transferNumber, payloadHash, divisionId: draft.divisionId, destinationDivisionId,
    ...(batch ? { batchId: batch.id, batchNumber: batch.number ?? transferNumber } : {}),
    sourceLocationId: sourceLocation.id, sourceLocationName: sourceLocation.name,
    destinationLocationId: destinationLocation.id, destinationLocationName: destinationLocation.name,
    productId: product.id, productName: product.name, sku: product.sku, unitId: product.unitId,
    quantity: Decimal128.fromString(transferQuantity.toFixed(unit.precision)), unitCost: Decimal128.fromString(sourceAverage),
    totalCost: Decimal128.fromString(moved.movements[0].totalCost), notes: draft.notes,
    status: 'completed', originMode: draft.originMode, createdByUserId: actor.id, occurredAt, createdAt: now
  }, { session });
  return { transferId: draft.transferId, transferNumber, quantity: transferQuantity.toFixed(unit.precision), totalCost: moved.movements[0].totalCost, duplicate: false };
}

// Both the direct endpoint and offline replay execute this in one Mongo transaction.
export async function transferCommandInTransaction(database: Db, session: ClientSession, actor: TransferActor, command: TransferCommand) {
  if (!('items' in command)) return transferStockInTransaction(database, session, actor, command);
  const { items, ...common } = command;
  const fingerprint = createHash('sha256').update(JSON.stringify(command)).digest('hex');
  const rows: Awaited<ReturnType<typeof transferStockInTransaction>>[] = [];
  for (let index = 0; index < items.length; index++) {
    const item = items[index];
    const hex = createHash('sha256').update(`stock-transfer:${common.transferId}:${index}`).digest('hex');
    const id = index === 0 ? common.transferId : `${hex.slice(0,8)}-${hex.slice(8,12)}-4${hex.slice(13,16)}-8${hex.slice(17,20)}-${hex.slice(20,32)}`;
    rows.push(await transferStockInTransaction(database, session, actor, { ...common, ...item, transferId: id }, { id: common.transferId, fingerprint, number: rows[0]?.transferNumber }));
  }
  const first = rows[0];
  const duplicate = rows.every(row => row.duplicate);
  return { ...first, duplicate, totalCost: rows.reduce((sum, row) => sum.plus(row.totalCost), decimal('0')).toFixed(2), itemCount: rows.length };
}
