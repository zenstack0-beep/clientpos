import { createHash, randomUUID } from 'node:crypto';
import Decimal from 'decimal.js';
import { Decimal128, type ClientSession, type Db } from 'mongodb';
import { hasPermission } from '@/lib/auth/permissions';
import { decimal, money, quantity } from '@/lib/financial/decimal';
import { appendJournalEntry } from '@/modules/accounting/ledger';
import { ensurePurchaseReturnVarianceAccount } from '@/migrations/0010-purchase-returns';
import { addCashSessionAmount, findOpenCashSession } from '@/modules/accounting/cash-sessions';
import { purchaseReturnSchema, type PurchaseReturnDraft } from '@/lib/validation/purchase-return';
import { assertPurchaseStockUnused } from './void-stock-guard';
import { calculateInventoryReturnCost, calculatePurchaseReturnValue } from './return-math';

type Actor = { id: string; role: string; deviceId?: string };
type PurchaseLine = { productId: string; name: string; sku: string; unitId: string; quantity: Decimal128; landedUnitCost: Decimal128; totalCost: Decimal128; allocations?: Array<{ locationId: string; quantity: string; transferId?: string }> };
type PurchaseRecord = { id: string; divisionId: string; locationId: string; supplierId: string; supplierName: string; purchaseNumber: string; items: PurchaseLine[]; dueAmount: Decimal128; payments: Array<{ method: string; amount: Decimal128 }>; status?: string; void?: boolean; supplierInvoiceNumber?: string; createdByUserId?: string; createdAt?: Date; occurredAt?: Date };
type ReturnLine = { lineIndex: number; quantity: Decimal128; totalCost: Decimal128; stockCost: Decimal128 };
type LineAggregate = { _id: number; quantity: Decimal128; totalCost: Decimal128 };
type TenderAggregate = { _id: string; refundAmount: Decimal128; payableApplied: Decimal128 };
type BalanceDocument = { _id: string; productId: string; locationId: string; onHand?: Decimal128; reserved?: Decimal128; offlineAllocated?: Decimal128; weightedAverageCost?: Decimal128; stockValue?: Decimal128; revision?: number; createdAt?: Date; updatedAt?: Date };

const externalAccounts: Record<'cash' | 'bank_transfer', string> = { cash: 'account-1000', bank_transfer: 'account-1010' };
const payloadHash = (draft: PurchaseReturnDraft) => createHash('sha256').update(JSON.stringify(draft)).digest('hex');
const text = (value: unknown, fallback = '0') => value && typeof value === 'object' && 'toString' in value ? String(value) : typeof value === 'string' || typeof value === 'number' ? String(value) : fallback;

export async function createPurchaseReturnInTransaction(database: Db, session: ClientSession, actor: Actor, draft: PurchaseReturnDraft) {
  if (!hasPermission(actor.role, 'purchases.manage')) throw new Error('PURCHASE_RETURN_NOT_AUTHORIZED');
  if (draft.voidPurchase && actor.role !== 'owner') throw new Error('PURCHASE_VOID_NOT_AUTHORIZED');
  if (draft.voidPurchase && (draft.refundMethod !== 'supplier_credit' || draft.originMode !== 'online' || draft.occurredAt)) throw new Error('PURCHASE_VOID_INVALID');
  const returns = database.collection('purchase_returns'), bodyHash = payloadHash(draft);
  const duplicate = await returns.findOne<{ id: string; payloadHash: string; createdByUserId: string; returnNumber: string; refundAmount: Decimal128 }>({ id: draft.returnId }, { session });
  if (duplicate) {
    if (duplicate.payloadHash !== bodyHash || duplicate.createdByUserId !== actor.id) throw new Error('PURCHASE_RETURN_ID_CONFLICT');
    return { returnId: duplicate.id, returnNumber: duplicate.returnNumber, refundAmount: duplicate.refundAmount.toString(), duplicate: true };
  }
  const purchase = await database.collection<PurchaseRecord>('purchases').findOne({ id: draft.purchaseId, divisionId: draft.divisionId }, { session });
  if (!purchase) throw new Error('PURCHASE_RETURN_SOURCE_UNAVAILABLE');
  if (purchase.status === 'void' || purchase.void === true) throw new Error('PURCHASE_ALREADY_VOID');
  if (draft.voidPurchase) {
    if (await returns.findOne({ purchaseId: purchase.id }, { session, projection: { _id: 1 } })) throw new Error('PURCHASE_VOID_PRIOR_RETURN');
    if (!purchase.items.length || draft.lines.length !== purchase.items.length ||
        new Set(draft.lines.map(line => line.lineIndex)).size !== purchase.items.length ||
        !draft.lines.every(line => purchase.items[line.lineIndex] && decimal(line.quantity).eq(purchase.items[line.lineIndex].quantity.toString()))) {
      throw new Error('PURCHASE_VOID_INVALID');
    }
  }
  if (draft.voidPurchase) await assertPurchaseStockUnused(database, session, purchase);
  let cashSession: Awaited<ReturnType<typeof findOpenCashSession>> = null;
  if (draft.refundMethod === 'cash') {
    if (draft.originMode === 'offline') throw new Error('CASH_REFUND_REQUIRES_ONLINE');
    if (!draft.cashSessionId) throw new Error('CASH_SESSION_REQUIRED');
    cashSession = await findOpenCashSession(database, session, actor.id, draft.cashSessionId, purchase.divisionId, actor.deviceId || '');
    if (!cashSession) throw new Error('CASH_SESSION_UNAVAILABLE');
  }

  const previousLines = await returns.aggregate<LineAggregate>([
    { $match: { purchaseId: purchase.id } }, { $unwind: '$lines' },
    { $group: { _id: '$lines.lineIndex', quantity: { $sum: '$lines.quantity' }, totalCost: { $sum: '$lines.totalCost' } } }
  ], { session }).toArray();
  const previousTenders = await returns.aggregate<TenderAggregate>([
    { $match: { purchaseId: purchase.id } },
    { $group: { _id: '$refundMethod', refundAmount: { $sum: '$refundAmount' }, payableApplied: { $sum: '$payableApplied' } } }
  ], { session }).toArray();
  const lineReturnByIndex = new Map(previousLines.map(row => [row._id, row]));
  const tenderReturnByMethod = new Map(previousTenders.map(row => [row._id, row]));
  const config = await database.collection<{ _id: string; units: Array<{ id: string; precision: number }> }>('catalog_config').findOne({ _id: 'main' }, { session });
  if (!config) throw new Error('CATALOG_CONFIGURATION_UNAVAILABLE');
  const savedLines: ReturnLine[] = [];
  let refundAmount = new Decimal(0);
  const occurredAt = new Date(draft.occurredAt || Date.now()), now = new Date();

  for (const item of draft.lines) {
    const source = purchase.items[item.lineIndex];
    if (!source) throw new Error('PURCHASE_RETURN_LINE_UNAVAILABLE');
    const unit = config.units.find(row => row.id === source.unitId);
    if (!unit) throw new Error('PRODUCT_UNIT_UNAVAILABLE');
    const requested = quantity(item.quantity, unit.precision);
    const previous = lineReturnByIndex.get(item.lineIndex);
    const { returnCost } = calculatePurchaseReturnValue({
      receivedQuantity: source.quantity.toString(), requestedQuantity: requested.toString(),
      previouslyReturnedQuantity: text(previous?.quantity), receivedCost: source.totalCost.toString(),
      previouslyReturnedCost: text(previous?.totalCost)
    });
    const allocations = draft.voidPurchase ? source.allocations ?? [] : [];
    const assigned = new Set<string>();
    let atReceiving = requested;
    const stockLocations = allocations.map(allocation => {
      if (!['aquarium-shop', 'fish-farm', 'aquarium-service'].includes(allocation.locationId) ||
          allocation.locationId === purchase.locationId || assigned.has(allocation.locationId)) throw new Error('PURCHASE_VOID_INVALID');
      const assignedQuantity = quantity(allocation.quantity, unit.precision);
      if (!assignedQuantity.gt(0)) throw new Error('PURCHASE_VOID_INVALID');
      assigned.add(allocation.locationId);
      atReceiving = atReceiving.minus(assignedQuantity);
      return { locationId: allocation.locationId, divisionId: allocation.locationId, quantity: assignedQuantity };
    });
    if (atReceiving.lt(0)) throw new Error('PURCHASE_VOID_INVALID');
    if (atReceiving.gt(0)) stockLocations.unshift({ locationId: purchase.locationId, divisionId: purchase.divisionId, quantity: atReceiving });
    let totalStockCost = new Decimal(0);
    for (const stockLocation of stockLocations) {
      const stockId = `${source.productId}|${stockLocation.locationId}`;
      const balances = database.collection<BalanceDocument>('stock_balances');
      const balance = await balances.findOne({ _id: stockId }, { session });
      const onHand = decimal(text(balance?.onHand));
      const reserved = decimal(text(balance?.reserved));
      const offlineAllocated = decimal(text(balance?.offlineAllocated));
      if (onHand.minus(reserved).minus(offlineAllocated).lt(stockLocation.quantity)) throw new Error('PURCHASE_RETURN_STOCK_UNAVAILABLE');
      if (onHand.lte(0)) throw new Error('PURCHASE_RETURN_STOCK_UNAVAILABLE');
      const currentValue = decimal(balance?.stockValue ? text(balance.stockValue) : money(onHand.times(text(balance?.weightedAverageCost))).toFixed(2));
      const inventoryReturn = calculateInventoryReturnCost({ onHandQuantity: onHand.toString(), requestedQuantity: stockLocation.quantity.toString(), stockValue: currentValue.toString() });
      const stockCost = inventoryReturn.stockCost;
      totalStockCost = totalStockCost.plus(stockCost);
      const nextQuantity = inventoryReturn.remainingQuantity;
      const nextValue = inventoryReturn.remainingStockValue;
      if (nextQuantity.isZero() && nextValue.gt('0.01')) throw new Error('PURCHASE_RETURN_STOCK_VALUE_RECONCILIATION_REQUIRED');
      const nextAverage = nextQuantity.isZero() ? new Decimal(0) : nextValue.div(nextQuantity).toDecimalPlaces(8, Decimal.ROUND_HALF_UP);
      const stockUpdate = await balances.updateOne({ _id: stockId }, { $set: {
        productId: source.productId, locationId: stockLocation.locationId,
        onHand: Decimal128.fromString(nextQuantity.toFixed(unit.precision)), reserved: Decimal128.fromString(reserved.toString()),
        offlineAllocated: Decimal128.fromString(offlineAllocated.toString()), weightedAverageCost: Decimal128.fromString(nextAverage.toFixed(8)),
        stockValue: Decimal128.fromString(money(nextValue).toFixed(2)), revision: Number(balance?.revision || 0) + 1,
        updatedAt: now
      } }, { session });
      if (stockUpdate.matchedCount !== 1) throw new Error('PURCHASE_RETURN_STOCK_UNAVAILABLE');
      await database.collection('inventory_movements').insertOne({
        id: randomUUID(), operationId: draft.returnId, lineId: draft.voidPurchase ? `${item.lineIndex}:${stockLocation.locationId}` : String(item.lineIndex), productId: source.productId,
        divisionId: stockLocation.divisionId, locationId: stockLocation.locationId, kind: 'purchase-return',
        quantityDelta: Decimal128.fromString(stockLocation.quantity.negated().toFixed(unit.precision)),
        unitCost: Decimal128.fromString(stockCost.div(stockLocation.quantity).toDecimalPlaces(8, Decimal.ROUND_HALF_UP).toFixed(8)), totalCost: Decimal128.fromString(stockCost.toFixed(2)),
        sourceType: 'purchase-return', sourceId: draft.returnId, occurredAt, createdAt: now
      }, { session });
    }
    savedLines.push({ lineIndex: item.lineIndex, quantity: Decimal128.fromString(requested.toFixed(unit.precision)), totalCost: Decimal128.fromString(returnCost.toFixed(2)), stockCost: Decimal128.fromString(totalStockCost.toFixed(2)) });
    refundAmount = refundAmount.plus(returnCost);
  }
  refundAmount = money(refundAmount);
  if (!refundAmount.isPositive()) throw new Error('PURCHASE_RETURN_AMOUNT_INVALID');

  let payableApplied = new Decimal(0), supplierAdvance = new Decimal(0);
  if (draft.refundMethod === 'supplier_credit') {
    const allocations = await database.collection<{ total: Decimal128 }>('supplier_payment_allocations').aggregate([
      { $match: { purchaseId: purchase.id } }, { $group: { _id: null, total: { $sum: '$amount' } } }
    ], { session }).next();
    const laterPaid = decimal(text(allocations?.total));
    // The allocation ledger includes both later supplier payments and the payable
    // portion of earlier supplier return credits, so subtract it only once.
    const openPayable = Decimal.max(0, decimal(purchase.dueAmount.toString()).minus(laterPaid));
    payableApplied = Decimal.min(refundAmount, openPayable);
    supplierAdvance = refundAmount.minus(payableApplied);
    const supplierBalance = await database.collection<{ supplierId: string; balance?: Decimal128; advance?: Decimal128 }>('supplier_balances').findOne({ supplierId: purchase.supplierId }, { session });
    if (payableApplied.gt(0) && (!supplierBalance || decimal(text(supplierBalance.balance)).lt(payableApplied))) throw new Error('SUPPLIER_LEDGER_RECONCILIATION_REQUIRED');
    if (payableApplied.gt(0) || supplierAdvance.gt(0)) {
      await database.collection('supplier_balances').updateOne({ supplierId: purchase.supplierId }, {
        $setOnInsert: { supplierId: purchase.supplierId, createdAt: now },
        $inc: { balance: Decimal128.fromString(payableApplied.negated().toFixed(2)), advance: Decimal128.fromString(supplierAdvance.toFixed(2)) },
        $set: { updatedAt: now }
      }, { upsert: true, session });
    }
    if (payableApplied.gt(0)) await database.collection('supplier_payment_allocations').insertOne({
      id: randomUUID(), paymentId: draft.returnId, purchaseId: purchase.id, supplierId: purchase.supplierId, divisionId: purchase.divisionId,
      amount: Decimal128.fromString(payableApplied.toFixed(2)), sourceType: 'purchase-return-credit', createdAt: now
    }, { session });
  } else {
    const originalTender = purchase.payments.filter(payment => payment.method === draft.refundMethod).reduce((sum, row) => sum.plus(row.amount.toString()), new Decimal(0));
    const priorRefund = decimal(text(tenderReturnByMethod.get(draft.refundMethod)?.refundAmount));
    if (refundAmount.gt(originalTender.minus(priorRefund))) throw new Error('PURCHASE_RETURN_EXCEEDS_REFUNDABLE_TENDER');
  }

  const year = occurredAt.getUTCFullYear(), counterId = `purchase-returns-${year}`;
  const counters = database.collection<{ _id: string; value: number }>('document_counters');
  await counters.updateOne({ _id: counterId }, { $inc: { value: 1 }, $setOnInsert: { createdAt: now } }, { upsert: true, session });
  const counter = await counters.findOne({ _id: counterId }, { session });
  if (!counter) throw new Error('PURCHASE_RETURN_NUMBER_UNAVAILABLE');
  const returnNumber = `BWPR-${year}-${String(counter.value).padStart(6, '0')}`;
  const refundStatus = draft.refundMethod === 'bank_transfer' ? 'unverified' : 'recorded';
  await returns.insertOne({
    id: draft.returnId, returnNumber, payloadHash: bodyHash, purchaseId: purchase.id, purchaseNumber: purchase.purchaseNumber,
    divisionId: purchase.divisionId, locationId: purchase.locationId, supplierId: purchase.supplierId, supplierName: purchase.supplierName,
    refundMethod: draft.refundMethod, refundStatus, refundAmount: Decimal128.fromString(refundAmount.toFixed(2)), payableApplied: Decimal128.fromString(payableApplied.toFixed(2)),
    ...(cashSession ? { cashSessionId: cashSession.id } : {}),
    supplierAdvance: Decimal128.fromString(supplierAdvance.toFixed(2)), ...(draft.voidPurchase && { voidPurchase: true }), lines: savedLines, reason: draft.reason, notes: draft.notes,
    originMode: draft.originMode, createdByUserId: actor.id, occurredAt, createdAt: now
  }, { session });
  const stockCost = savedLines.reduce((sum, line) => sum.plus(line.stockCost.toString()), new Decimal(0));
  const variance = refundAmount.minus(stockCost);
  const journalLines = [
    ...(draft.refundMethod === 'supplier_credit' ? [
      ...(payableApplied.gt(0) ? [{ accountId: 'account-2000', debit: payableApplied.toFixed(2), credit: '0.00', divisionId: purchase.divisionId, memo: 'Supplier payable credited' }] : []),
      ...(supplierAdvance.gt(0) ? [{ accountId: 'account-1300', debit: supplierAdvance.toFixed(2), credit: '0.00', divisionId: purchase.divisionId, memo: 'Supplier return credit' }] : [])
    ] : [{ accountId: externalAccounts[draft.refundMethod], debit: refundAmount.toFixed(2), credit: '0.00', divisionId: purchase.divisionId, memo: `${draft.refundMethod} purchase refund` }]),
    ...(stockCost.gt(0) ? [{ accountId: 'account-1200', debit: '0.00', credit: stockCost.toFixed(2), divisionId: purchase.divisionId, memo: 'Purchase return inventory removal at carrying value' }] : []),
    ...(variance.gt(0) ? [{ accountId: 'account-5200', debit: '0.00', credit: variance.toFixed(2), divisionId: purchase.divisionId, memo: 'Purchase return cost variance' }] : []),
    ...(variance.lt(0) ? [{ accountId: 'account-5200', debit: variance.abs().toFixed(2), credit: '0.00', divisionId: purchase.divisionId, memo: 'Purchase return cost variance' }] : [])
  ];
  if (!variance.isZero()) await ensurePurchaseReturnVarianceAccount(database, session, now);
  await appendJournalEntry(database, session, { transactionId: draft.returnId, divisionId: purchase.divisionId, occurredAt, description: `${draft.voidPurchase ? 'Purchase void' : 'Purchase return'} ${returnNumber} · ${purchase.purchaseNumber}`, lines: journalLines });
  if (draft.voidPurchase) {
    const marked = await database.collection('purchases').updateOne({ id: purchase.id, status: { $ne: 'void' }, void: { $ne: true } }, {
      $set: { status: 'void', voidedAt: now, voidedBy: actor.id, voidReason: draft.reason, voidReturnId: draft.returnId, updatedAt: now }
    }, { session });
    if (marked.matchedCount !== 1) throw new Error('PURCHASE_ALREADY_VOID');
  }
  if (cashSession) await addCashSessionAmount(database, session, { sessionId: cashSession.id, actorId: actor.id, divisionId: purchase.divisionId, deviceId: actor.deviceId || '', field: 'cashPurchaseRefunds', amount: refundAmount.toFixed(2) });
  return { returnId: draft.returnId, returnNumber, refundAmount: refundAmount.toFixed(2), duplicate: false };
}

export function parsePurchaseReturn(value: unknown) { return purchaseReturnSchema.safeParse(value); }
