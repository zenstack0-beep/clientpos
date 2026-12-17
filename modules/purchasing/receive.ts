import { hasPermission } from '@/lib/auth/permissions';
import { transferStockInTransaction } from '@/modules/inventory/transfer';
import { createHash, randomUUID } from 'node:crypto';
import Decimal from 'decimal.js';
import { Decimal128, type ClientSession, type Db } from 'mongodb';
import { decimal, money, quantity } from '@/lib/financial/decimal';
import { splitReceiptLine } from './placements';
import { receiveAtBookValue } from '@/modules/costing/weighted-average';
import { appendJournalEntry } from '@/modules/accounting/ledger';
import { addCashSessionAmount, findOpenCashSession } from '@/modules/accounting/cash-sessions';
import type { PurchaseDraft } from '@/lib/validation/purchase';
import { defaultBusinessSettings, readBusinessSettings } from '@/lib/settings/business-settings';

type PurchaseActor = { id: string; role: string; deviceId?: string };
type ExistingPurchase = { id: string; payloadHash: string; createdByUserId: string; purchaseNumber: string; totalAmount: Decimal128; paidAmount: Decimal128; dueAmount: Decimal128 };
type PurchaseProduct = { id: string; name: string; sku: string; unitId: string; active: boolean; trackStock: boolean; cost?: Decimal128 };
type DraftLine = { allocations: { locationId: string; quantity: string }[]; product: PurchaseProduct; quantity: Decimal; unitCost: Decimal; baseAmount: Decimal };
type StockBalanceDocument = { _id: string; productId: string; locationId: string; onHand?: Decimal128; reserved?: Decimal128; offlineAllocated?: Decimal128; weightedAverageCost?: Decimal128; stockValue?: Decimal128; revision?: number; createdAt?: Date; updatedAt?: Date };

function payloadHash(draft: PurchaseDraft): string { return createHash('sha256').update(JSON.stringify(draft)).digest('hex'); }
function decimalText(value: unknown, fallback = '0'): string { return value && typeof value === 'object' && 'toString' in value ? String(value) : typeof value === 'string' || typeof value === 'number' ? String(value) : fallback; }

export async function receivePurchaseInTransaction(database: Db, session: ClientSession, actor: PurchaseActor, draft: PurchaseDraft) {
  const purchaseHash = payloadHash(draft);
  const purchases = database.collection<ExistingPurchase & Record<string, unknown>>('purchases');
  const duplicate = await purchases.findOne({ id: draft.purchaseId }, { session });
  if (duplicate) {
    if (duplicate.createdByUserId !== actor.id || duplicate.payloadHash !== purchaseHash) throw new Error('PURCHASE_ID_CONFLICT');
    return { purchaseId: duplicate.id, purchaseNumber: duplicate.purchaseNumber, totalAmount: decimalText(duplicate.totalAmount), paidAmount: decimalText(duplicate.paidAmount), dueAmount: decimalText(duplicate.dueAmount), duplicate: true };
  }
  const division = await database.collection('divisions').findOne({ id: draft.divisionId, active: true }, { session, projection: { _id: 0, id: 1 } });
  if (!division) throw new Error('DIVISION_UNAVAILABLE');
  const location = await database.collection('inventory_locations').findOne({ id: draft.locationId, active: true, divisionIds: draft.divisionId }, { session, projection: { _id: 0, id: 1 } });
  if (!location) throw new Error('LOCATION_UNAVAILABLE');
  const supplier = await database.collection<{ id: string; name: string; active: boolean }>('suppliers').findOne({ id: draft.supplierId, active: true }, { session, projection: { _id: 0, id: 1, name: 1, active: 1 } });
  if (!supplier) throw new Error('SUPPLIER_UNAVAILABLE');
  const config = await database.collection<{ _id: string; units: Array<{ id: string; precision: number }> }>('catalog_config').findOne({ _id: 'main' }, { session, projection: { units: 1 } });
  if (!config) throw new Error('CATALOG_CONFIGURATION_UNAVAILABLE');
  const products = database.collection<PurchaseProduct>('products');
  const draftLines: DraftLine[] = [];
  for (const row of draft.items) {
    const product = await products.findOne({ id: row.productId, active: true, trackStock: true }, { session, projection: { _id: 0, id: 1, name: 1, sku: 1, unitId: 1, active: 1, trackStock: 1, cost: 1 } });
    if (!product) throw new Error('PRODUCT_UNAVAILABLE');
    const unit = config.units.find(value => value.id === product.unitId);
    if (!unit) throw new Error('PRODUCT_UNIT_UNAVAILABLE');
    const quantityValue = quantity(row.quantity, unit.precision);
    const unitCost = money(row.unitCost);
    if (quantityValue.lte(0) || unitCost.isNegative()) throw new Error('INVALID_PURCHASE_LINE');
    const allocations = row.allocations ?? [];
    if (allocations.length) {
      if (!hasPermission(actor.role, 'inventory.transfer')) throw new Error('TRANSFER_NOT_AUTHORIZED');
      if (draft.locationId !== 'main-warehouse' || new Set(allocations.map(row => row.locationId)).size !== allocations.length) throw new Error('INVALID_PURCHASE_ALLOCATION');
      const total = allocations.reduce((sum, destination) => {
        const amount = decimal(destination.quantity);
        if (amount.lte(0) || amount.decimalPlaces() > unit.precision) throw new Error('INVALID_PURCHASE_ALLOCATION');
        return sum.plus(amount);
      }, new Decimal(0));
      if (total.gt(quantityValue)) throw new Error('INVALID_PURCHASE_ALLOCATION');
    }
    draftLines.push({ allocations, product, quantity: quantityValue, unitCost, baseAmount: money(quantityValue.times(unitCost)) });
  }
  const goodsAmount = draftLines.reduce((sum, line) => sum.plus(line.baseAmount), new Decimal(0));
  const invoiceDiscount = money(draft.invoiceDiscount);
  const extraCost = money(decimal(draft.freightCost).plus(draft.otherLandedCost));
  if (invoiceDiscount.gt(goodsAmount)) throw new Error('INVALID_PURCHASE_DISCOUNT');
  const landedTotal = money(goodsAmount.minus(invoiceDiscount).plus(extraCost));
  if (landedTotal.lte(0)) throw new Error('PURCHASE_TOTAL_INVALID');

  let allocatedDiscount = new Decimal(0), allocatedExtra = new Decimal(0);
  const inventory = database.collection<StockBalanceDocument>('stock_balances');
  const movements = database.collection('inventory_movements');
  const storedLines: Array<Record<string, unknown>> = [];
  let inventoryValue = new Decimal(0);
  const now = new Date(), occurredAt = new Date(draft.occurredAt || now);
  for (let index = 0; index < draftLines.length; index++) {
    const row = draftLines[index];
    const discountShare = index === draftLines.length - 1 ? invoiceDiscount.minus(allocatedDiscount) : goodsAmount.isZero() ? new Decimal(0) : money(invoiceDiscount.times(row.baseAmount).div(goodsAmount));
    const extraShare = index === draftLines.length - 1 ? extraCost.minus(allocatedExtra) : goodsAmount.isZero() ? (draftLines.length === 1 ? extraCost : new Decimal(0)) : money(extraCost.times(row.baseAmount).div(goodsAmount));
    allocatedDiscount = allocatedDiscount.plus(discountShare); allocatedExtra = allocatedExtra.plus(extraShare);
    const lineLandedAmount = money(row.baseAmount.minus(discountShare).plus(extraShare));
    const landedUnitCost = row.quantity.isZero() ? new Decimal(0) : lineLandedAmount.div(row.quantity).toDecimalPlaces(8, Decimal.ROUND_HALF_UP);
    const stockId = `${row.product.id}|${draft.locationId}`;
    const balance = await inventory.findOne({ _id: stockId }, { session });
    const currentQuantity = decimal(decimalText(balance?.onHand));
    const currentAverage = decimal(decimalText(balance?.weightedAverageCost));
    const weighted = receiveAtBookValue({ quantity: currentQuantity.toFixed(3), averageUnitCost: currentAverage.toFixed(8),
      stockValue: balance?.stockValue && decimalText(balance.stockValue) }, row.quantity.toFixed(3), lineLandedAmount.toFixed(2));
    const nextBalance = {
      _id: stockId, productId: row.product.id, locationId: draft.locationId,
      onHand: Decimal128.fromString(weighted.quantity), reserved: Decimal128.fromString(decimalText(balance?.reserved)),
      offlineAllocated: Decimal128.fromString(decimalText(balance?.offlineAllocated)), weightedAverageCost: Decimal128.fromString(weighted.averageUnitCost),
      stockValue: Decimal128.fromString(weighted.stockValue), revision: Number(balance?.revision || 0) + 1,
      createdAt: balance?.createdAt || now, updatedAt: now
    };
    await inventory.replaceOne({ _id: stockId }, nextBalance, { upsert: true, session });
    const movementTotal = lineLandedAmount;
    await movements.insertOne({
      id: randomUUID(), operationId: draft.purchaseId, lineId: String(index), productId: row.product.id,
      divisionId: draft.divisionId, locationId: draft.locationId, kind: 'receipt',
      quantityDelta: Decimal128.fromString(row.quantity.toFixed(3)), unitCost: Decimal128.fromString(landedUnitCost.toFixed(8)),
      totalCost: Decimal128.fromString(movementTotal.toFixed(2)), sourceType: 'purchase', sourceId: draft.purchaseId,
      occurredAt, createdAt: now
    }, { session });
    await products.updateOne({ id: row.product.id }, { $set: { cost: Decimal128.fromString(row.unitCost.toFixed(2)), latestPurchaseCost: Decimal128.fromString(row.unitCost.toFixed(2)), updatedAt: now } }, { session });
    inventoryValue = inventoryValue.plus(movementTotal);
    const recordedAllocations = [];
    const destinations = splitReceiptLine({ name: row.product.name, unitId: row.product.unitId, quantity: row.quantity.toString(), totalCost: movementTotal.toFixed(2), allocations: row.allocations }, draft.locationId, draft.divisionId);
    for (const allocation of destinations.filter(part => part.locationId !== draft.locationId)) {
      const transfer = await transferStockInTransaction(database, session, actor, {
        transferId: randomUUID(), divisionId: draft.divisionId, destinationDivisionId: allocation.locationId,
        sourceLocationId: draft.locationId, destinationLocationId: allocation.locationId,
        productId: row.product.id, quantity: allocation.quantity, occurredAt: occurredAt.toISOString(), originMode: draft.originMode,
        notes: `Goods receiving · ${draft.supplierInvoiceNumber}`
      }, undefined, { id: draft.purchaseId, cost: allocation.amount });
      recordedAllocations.push({ locationId: allocation.locationId, quantity: allocation.quantity, transferId: transfer.transferId, totalCost: Decimal128.fromString(allocation.amount) });
    }
    storedLines.push({ productId: row.product.id, name: row.product.name, sku: row.product.sku, unitId: row.product.unitId,
      quantity: Decimal128.fromString(row.quantity.toFixed(3)), purchaseUnitCost: Decimal128.fromString(row.unitCost.toFixed(2)),
      landedUnitCost: Decimal128.fromString(landedUnitCost.toFixed(8)), totalCost: Decimal128.fromString(movementTotal.toFixed(2)),
      ...(recordedAllocations.length ? { allocations: recordedAllocations } : {}) });
  }
  const paymentsTotal = draft.payments.reduce((sum, payment) => sum.plus(payment.amount), new Decimal(0));
  if (paymentsTotal.gt(inventoryValue)) throw new Error('PAYMENT_EXCEEDS_TOTAL');
  const cashPaymentTotal = money(draft.payments.filter(payment => payment.method === 'cash').reduce((sum, payment) => sum.plus(payment.amount), new Decimal(0)));
  let cashSession: Awaited<ReturnType<typeof findOpenCashSession>> = null;
  if (cashPaymentTotal.gt(0)) {
    if (!draft.cashSessionId) throw new Error('CASH_SESSION_REQUIRED');
    cashSession = await findOpenCashSession(database, session, actor.id, draft.cashSessionId, draft.divisionId, actor.deviceId || '');
    if (!cashSession) throw new Error('CASH_SESSION_UNAVAILABLE');
  }
  const supplierAdvanceUse = draft.payments.filter(payment => payment.method === 'supplier_advance').reduce((sum, payment) => sum.plus(payment.amount), new Decimal(0));
  if (supplierAdvanceUse.gt(0)) {
    const currentSupplierBalance = await database.collection<{ supplierId: string; balance?: Decimal128; advance?: Decimal128 }>('supplier_balances').findOne({ supplierId: supplier.id }, { session });
    if (supplierAdvanceUse.gt(decimal(decimalText(currentSupplierBalance?.advance)))) throw new Error('SUPPLIER_ADVANCE_INSUFFICIENT');
    await database.collection('supplier_balances').updateOne({ supplierId: supplier.id }, { $inc: { advance: Decimal128.fromString(supplierAdvanceUse.negated().toFixed(2)) }, $set: { updatedAt: new Date() } }, { session });
  }
  const dueAmount = money(inventoryValue.minus(paymentsTotal));
  if (dueAmount.gt(0)) {
    await database.collection('supplier_balances').updateOne(
      { supplierId: supplier.id },
      { $setOnInsert: { supplierId: supplier.id, createdAt: now }, $inc: { balance: Decimal128.fromString(dueAmount.toFixed(2)) }, $set: { updatedAt: now } },
      { upsert: true, session }
    );
  }
  const counterId = `purchases-${occurredAt.getUTCFullYear()}`;
  await database.collection<{ _id: string; value: number }>('document_counters').updateOne({ _id: counterId }, { $inc: { value: 1 }, $setOnInsert: { createdAt: now } }, { upsert: true, session });
  const counter = await database.collection<{ _id: string; value: number }>('document_counters').findOne({ _id: counterId }, { session });
  if (!counter) throw new Error('PURCHASE_NUMBER_UNAVAILABLE');
  const businessConfig = await database.collection<{ _id: string; settings?: unknown }>('business_config').findOne({ _id: 'main' }, { session, projection: { settings: 1 } });
  const businessSettings = businessConfig?.settings ? readBusinessSettings(businessConfig.settings) : defaultBusinessSettings;
  const purchaseNumber = `${businessSettings.purchasePrefix}-${occurredAt.getUTCFullYear()}-${String(counter.value).padStart(6, '0')}`;
  const paidAmount = money(paymentsTotal);
  const payments = draft.payments.map(payment => ({ id: randomUUID(), method: payment.method, amount: Decimal128.fromString(money(payment.amount).toFixed(2)), ...(payment.method === 'cash' && cashSession ? { cashSessionId: cashSession.id } : {}), status: payment.method === 'cash' ? 'recorded' : payment.method === 'supplier_advance' ? 'allocated' : 'unverified', recordedAt: now }));
  await purchases.insertOne({
    id: draft.purchaseId, purchaseNumber, supplierInvoiceNumber: draft.supplierInvoiceNumber, payloadHash: purchaseHash,
    supplierId: supplier.id, supplierName: supplier.name, divisionId: draft.divisionId, locationId: draft.locationId,
    items: storedLines, freightCost: Decimal128.fromString(money(draft.freightCost).toFixed(2)),
    otherLandedCost: Decimal128.fromString(money(draft.otherLandedCost).toFixed(2)),
    invoiceDiscount: Decimal128.fromString(invoiceDiscount.toFixed(2)), totalAmount: Decimal128.fromString(inventoryValue.toFixed(2)),
    paidAmount: Decimal128.fromString(paidAmount.toFixed(2)), dueAmount: Decimal128.fromString(dueAmount.toFixed(2)), payments,
    ...(cashSession ? { cashSessionId: cashSession.id } : {}),
    notes: draft.notes, originMode: draft.originMode, createdByUserId: actor.id, occurredAt, createdAt: now
  }, { session });
  const journalLines = [{ accountId: 'account-1200', debit: inventoryValue.toFixed(2), credit: '0.00', divisionId: draft.divisionId, locationId: draft.locationId, memo: 'Inventory received' },
    ...draft.payments.map(payment => ({ accountId: payment.method === 'cash' ? 'account-1000' : payment.method === 'bank_transfer' ? 'account-1010' : 'account-1300', debit: '0.00', credit: money(payment.amount).toFixed(2), divisionId: draft.divisionId, memo: payment.method })),
    ...(dueAmount.gt(0) ? [{ accountId: 'account-2000', debit: '0.00', credit: dueAmount.toFixed(2), divisionId: draft.divisionId, memo: 'Supplier payable' }] : [])];
  await appendJournalEntry(database, session, { transactionId: draft.purchaseId, divisionId: draft.divisionId, occurredAt, description: `Goods received ${purchaseNumber}`, lines: journalLines });
  if (cashSession && cashPaymentTotal.gt(0)) await addCashSessionAmount(database, session, { sessionId: cashSession.id, actorId: actor.id, divisionId: draft.divisionId, deviceId: actor.deviceId || '', field: 'cashPayments', amount: cashPaymentTotal.toFixed(2) });
  return { purchaseId: draft.purchaseId, purchaseNumber, totalAmount: inventoryValue.toFixed(2), paidAmount: paidAmount.toFixed(2), dueAmount: dueAmount.toFixed(2), duplicate: false };
}
