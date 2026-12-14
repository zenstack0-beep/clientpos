import { createHash, randomUUID } from 'node:crypto';
import Decimal from 'decimal.js';
import { Decimal128, type ClientSession, type Db } from 'mongodb';
import { hasPermission } from '@/lib/auth/permissions';
import { decimal, money, quantity } from '@/lib/financial/decimal';
import { appendJournalEntry } from '@/modules/accounting/ledger';
import { addCashSessionAmount, expectedCash, findOpenCashSession } from '@/modules/accounting/cash-sessions';
import { saleReturnSchema, type SaleReturnDraft } from '@/lib/validation/sale-return';
import { ensureSaleReturnAccount } from '@/migrations/0009-sale-returns';
import { calculateReturnAmounts } from './return-math';

type Actor = { id: string; role: string; deviceId?: string };
type SaleLine = { productId: string; name: string; quantity: Decimal128; netAmount: Decimal128; stockUnitCost: Decimal128; costOfGoodsSold: Decimal128; unitId?: string; trackStock?: boolean };
type ReturnLine = { lineIndex: number; restock?: boolean; quantity: Decimal128; netAmount: Decimal128; costAmount: Decimal128 };
type SaleRecord = { id: string; void?: boolean; status?: string; reversal?: unknown; returnOperationVersion?: number; divisionId: string; locationId: string; customerId?: string | null; invoiceNumber: string; items: SaleLine[]; paidAmount: Decimal128; dueAmount: Decimal128; payments: Array<{ method: string; amount: Decimal128 }> };
type ReturnLineAggregate = { _id: number; quantity: Decimal128; netAmount: Decimal128; costAmount: Decimal128 };
type ReturnTenderAggregate = { _id: string; refundAmount: Decimal128; receivableApplied: Decimal128 };

const refundAccounts: Record<'cash' | 'card' | 'bank_transfer', string> = { cash: 'account-1000', card: 'account-1020', bank_transfer: 'account-1010' };
const hash = (value: object) => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const amountText = (value: unknown) => value && typeof value === 'object' && 'toString' in value ? String(value) : String(value ?? '0');
const currency = (value: Decimal) => money(value).toFixed(2);

export async function createSaleReturnInTransaction(database: Db, session: ClientSession, actor: Actor, draft: SaleReturnDraft) {
  if (!hasPermission(actor.role, 'sales.refund')) throw new Error('RETURN_NOT_AUTHORIZED');
  const returns = database.collection('sale_returns'), payloadHash = hash(draft);
  const duplicate = await returns.findOne<{ id: string; payloadHash: string; createdByUserId: string; returnNumber: string; refundAmount: Decimal128 }>({ id: draft.returnId }, { session });
  if (duplicate) {
    if (duplicate.payloadHash !== payloadHash || duplicate.createdByUserId !== actor.id) throw new Error('RETURN_ID_CONFLICT');
    return { returnId: duplicate.id, returnNumber: duplicate.returnNumber, refundAmount: duplicate.refundAmount.toString(), duplicate: true };
  }
  const sale = await database.collection<SaleRecord>('sales').findOne({ id: draft.saleId, divisionId: draft.divisionId }, { session });
  if (!sale) throw new Error('RETURN_SALE_UNAVAILABLE');
  // Serialize returns with full invoice reversals, including credit/non-stock returns.
  const guarded = await database.collection<SaleRecord>('sales').updateOne(
    { id: sale.id, divisionId: sale.divisionId, reversal: { $exists: false }, void: { $ne: true }, status: { $ne: 'void' } },
    { $inc: { returnOperationVersion: 1 } }, { session }
  );
  if (guarded.matchedCount !== 1) throw new Error('RETURN_SALE_REVERSED');
  let cashSession: Awaited<ReturnType<typeof findOpenCashSession>> = null;
  if (draft.refundMethod === 'cash') {
    if (!draft.cashSessionId) throw new Error('CASH_SESSION_REQUIRED');
    if (draft.originMode === 'offline') throw new Error('CASH_REFUND_REQUIRES_ONLINE');
    cashSession = await findOpenCashSession(database, session, actor.id, draft.cashSessionId, sale.divisionId, actor.deviceId || '');
    if (!cashSession || cashSession.locationId !== sale.locationId) throw new Error('CASH_SESSION_UNAVAILABLE');
  }
  const previousLines = await returns.aggregate<ReturnLineAggregate>([
    { $match: { saleId: sale.id } }, { $unwind: '$lines' },
    { $group: { _id: '$lines.lineIndex', quantity: { $sum: '$lines.quantity' }, netAmount: { $sum: '$lines.netAmount' }, costAmount: { $sum: '$lines.costAmount' } } }
  ], { session }).toArray();
  const previousTenders = await returns.aggregate<ReturnTenderAggregate>([
    { $match: { saleId: sale.id } },
    { $group: { _id: '$refundMethod', refundAmount: { $sum: '$refundAmount' }, receivableApplied: { $sum: '$receivableApplied' } } }
  ], { session }).toArray();
  const lineReturns = new Map(previousLines.map(row => [row._id, row]));
  const tenderReturns = new Map(previousTenders.map(row => [row._id, row]));
  const config = await database.collection<{ _id: string; units: Array<{ id: string; precision: number }> }>('catalog_config').findOne({ _id: 'main' }, { session });
  if (!config) throw new Error('CATALOG_CONFIGURATION_UNAVAILABLE');
  const savedLines: ReturnLine[] = [];
  let refundAmount = new Decimal(0), returnCost = new Decimal(0);
  for (const requested of draft.lines) {
    const source = sale.items[requested.lineIndex];
    if (!source) throw new Error('RETURN_LINE_UNAVAILABLE');
    const unit = config.units.find(item => item.id === source.unitId);
    if (!unit) throw new Error('PRODUCT_UNIT_UNAVAILABLE');
    const requestedQuantity = quantity(requested.quantity, unit.precision);
    const soldQuantity = decimal(source.quantity.toString());
    const prior = lineReturns.get(requested.lineIndex);
    const alreadyReturnedQuantity = decimal(amountText(prior?.quantity));
    const originalNet = decimal(source.netAmount.toString());
    const previousNet = decimal(amountText(prior?.netAmount));
    const originalCost = decimal(source.costOfGoodsSold.toString());
    const previousCost = decimal(amountText(prior?.costAmount));
    const { netAmount, costAmount } = calculateReturnAmounts({
      soldQuantity: soldQuantity.toString(), requestedQuantity: requestedQuantity.toString(), alreadyReturnedQuantity: alreadyReturnedQuantity.toString(),
      soldNetAmount: originalNet.toString(), alreadyReturnedNetAmount: previousNet.toString(),
      soldCostAmount: originalCost.toString(), alreadyReturnedCostAmount: previousCost.toString(), historicalUnitCost: source.stockUnitCost.toString()
    });

    const tracksStock = source.trackStock;
    if (typeof tracksStock !== 'boolean') throw new Error('RETURN_STOCK_SNAPSHOT_MISSING');
    const restock = tracksStock && requested.restock !== false;
    if (restock && requestedQuantity.gt(0)) {
      const balanceId = `${source.productId}|${sale.locationId}`;
      const balances = database.collection<Record<string, unknown> & { _id: string }>('stock_balances');
      const current = await balances.findOne({ _id: balanceId }, { session });
      const oldQuantity = decimal(amountText(current?.onHand));
      const oldValue = decimal(current?.stockValue ? amountText(current.stockValue) : decimal(amountText(current?.weightedAverageCost)).times(oldQuantity).toFixed(2));
      const newQuantity = oldQuantity.plus(requestedQuantity);
      const newValue = oldValue.plus(costAmount);
      const unitCost = newQuantity.isZero() ? new Decimal(0) : newValue.div(newQuantity).toDecimalPlaces(8, Decimal.ROUND_HALF_UP);
      const now = new Date();
      await balances.replaceOne({ _id: balanceId }, {
        _id: balanceId, productId: source.productId, locationId: sale.locationId,
        onHand: Decimal128.fromString(newQuantity.toFixed(unit.precision)), reserved: current?.reserved || Decimal128.fromString('0'),
        offlineAllocated: current?.offlineAllocated || Decimal128.fromString('0'), weightedAverageCost: Decimal128.fromString(unitCost.toFixed(8)),
        stockValue: Decimal128.fromString(currency(newValue)), revision: Number(current?.revision || 0) + 1,
        createdAt: current?.createdAt || now, updatedAt: now
      }, { upsert: true, session });
      await database.collection('inventory_movements').insertOne({
        id: randomUUID(), operationId: draft.returnId, lineId: String(requested.lineIndex), productId: source.productId,
        divisionId: sale.divisionId, locationId: sale.locationId, kind: 'return',
        quantityDelta: Decimal128.fromString(requestedQuantity.toFixed(unit.precision)),
        unitCost: Decimal128.fromString(decimal(source.stockUnitCost.toString()).toFixed(8)),
        totalCost: Decimal128.fromString(currency(costAmount)), sourceType: 'sale-return', sourceId: draft.returnId,
        occurredAt: new Date(draft.occurredAt || Date.now()), createdAt: now
      }, { session });
    }
    savedLines.push({ lineIndex: requested.lineIndex, quantity: Decimal128.fromString(requestedQuantity.toFixed(unit.precision)), netAmount: Decimal128.fromString(currency(netAmount)), costAmount: Decimal128.fromString(currency(costAmount)), ...(requested.restock === false && { restock: false }) });
    refundAmount = refundAmount.plus(netAmount);
    // Keep the historical cost on every return line for proportional rounding,
    // but only reverse COGS for goods that actually went back into stock.
    if (restock) returnCost = returnCost.plus(costAmount);
  }
  refundAmount = money(refundAmount);
  if (!refundAmount.gt(0)) throw new Error('RETURN_AMOUNT_INVALID');
  if (cashSession) {
    const drawer = await database.collection<Parameters<typeof expectedCash>[0]>('cash_sessions').findOne({ id: cashSession.id }, { session });
    if (!drawer || decimal(expectedCash(drawer)).lt(refundAmount)) throw new Error('CASH_REFUND_DRAWER_INSUFFICIENT');
  }
  const occurredAt = new Date(draft.occurredAt || Date.now()), now = new Date();

  let receivableApplied = new Decimal(0), advanceIssued = new Decimal(0);
  if (draft.refundMethod === 'customer_credit') {
    if (!sale.customerId) throw new Error('RETURN_CUSTOMER_REQUIRED');
    const allocations = await database.collection<{ total: Decimal128 }>('payment_allocations').aggregate([
      { $match: { saleId: sale.id, sourceType: { $ne: 'sale-return-credit' } } }, { $group: { _id: null, total: { $sum: '$amount' } } }
    ], { session }).next();
    const paidAfterSale = decimal(amountText(allocations?.total));
    const previousCreditApplied = previousTenders.reduce((sum, row) => sum.plus(row.receivableApplied.toString()), new Decimal(0));
    const unpaid = Decimal.max(0, decimal(sale.dueAmount.toString()).minus(paidAfterSale).minus(previousCreditApplied));
    receivableApplied = Decimal.min(refundAmount, unpaid);
    advanceIssued = refundAmount.minus(receivableApplied);
    const customerBalance = await database.collection<{ customerId: string; balance: Decimal128; advance?: Decimal128 }>('customer_balances').findOne({ customerId: sale.customerId }, { session });
    if (receivableApplied.gt(0) && (!customerBalance || decimal(customerBalance.balance.toString()).lt(receivableApplied))) throw new Error('CUSTOMER_LEDGER_RECONCILIATION_REQUIRED');
    if (receivableApplied.gt(0) || advanceIssued.gt(0)) {
      await database.collection('customer_balances').updateOne({ customerId: sale.customerId }, {
        $setOnInsert: { customerId: sale.customerId, createdAt: now },
        $inc: { balance: Decimal128.fromString(receivableApplied.negated().toFixed(2)), advance: Decimal128.fromString(advanceIssued.toFixed(2)) },
        $set: { updatedAt: now }
      }, { upsert: true, session });
    }
    if (receivableApplied.gt(0)) await database.collection('payment_allocations').insertOne({
      id: randomUUID(), paymentId: draft.returnId, saleId: sale.id, customerId: sale.customerId, divisionId: sale.divisionId,
      amount: Decimal128.fromString(receivableApplied.toFixed(2)), sourceType: 'sale-return-credit', createdAt: now
    }, { session });
  } else {
    const originalTender = sale.payments.filter(payment => payment.method === draft.refundMethod).reduce((sum, row) => sum.plus(row.amount.toString()), new Decimal(0));
    const alreadyRefunded = decimal(amountText(tenderReturns.get(draft.refundMethod)?.refundAmount));
    if (refundAmount.gt(originalTender.minus(alreadyRefunded))) throw new Error('RETURN_EXCEEDS_REFUNDABLE_TENDER');
  }

  const year = occurredAt.getUTCFullYear(), counterId = `sale-returns-${year}`;
  const counters = database.collection<{ _id: string; value: number }>('document_counters');
  await counters.updateOne({ _id: counterId }, { $inc: { value: 1 }, $setOnInsert: { createdAt: now } }, { upsert: true, session });
  const counter = await counters.findOne({ _id: counterId }, { session });
  if (!counter) throw new Error('RETURN_NUMBER_UNAVAILABLE');
  const returnNumber = `BWRT-${year}-${String(counter.value).padStart(6, '0')}`;
  const refundStatus = ['card', 'bank_transfer'].includes(draft.refundMethod) ? 'unverified' : 'recorded';
  await returns.insertOne({
    id: draft.returnId, returnNumber, payloadHash, saleId: sale.id, invoiceNumber: sale.invoiceNumber,
    divisionId: sale.divisionId, locationId: sale.locationId, customerId: sale.customerId || null,
    refundMethod: draft.refundMethod, ...(cashSession ? { cashSessionId: cashSession.id } : {}), refundStatus, refundAmount: Decimal128.fromString(refundAmount.toFixed(2)),
    receivableApplied: Decimal128.fromString(receivableApplied.toFixed(2)), advanceIssued: Decimal128.fromString(advanceIssued.toFixed(2)),
    lines: savedLines, reason: draft.reason, notes: draft.notes, originMode: draft.originMode,
    createdByUserId: actor.id, occurredAt, createdAt: now
  }, { session });
  const journalLines = [
    { accountId: 'account-4100', debit: refundAmount.toFixed(2), credit: '0.00', divisionId: sale.divisionId, memo: 'Sales return' },
    ...(draft.refundMethod === 'customer_credit' ? [
      ...(receivableApplied.gt(0) ? [{ accountId: 'account-1100', debit: '0.00', credit: receivableApplied.toFixed(2), divisionId: sale.divisionId, memo: 'Customer receivable credited' }] : []),
      ...(advanceIssued.gt(0) ? [{ accountId: 'account-2100', debit: '0.00', credit: advanceIssued.toFixed(2), divisionId: sale.divisionId, memo: 'Customer return credit' }] : [])
    ] : [{ accountId: refundAccounts[draft.refundMethod], debit: '0.00', credit: refundAmount.toFixed(2), divisionId: sale.divisionId, memo: `${draft.refundMethod} refund · ${refundStatus}` }]),
    ...(returnCost.gt(0) ? [
      { accountId: 'account-1200', debit: returnCost.toFixed(2), credit: '0.00', divisionId: sale.divisionId, memo: 'Returned inventory at original cost' },
      { accountId: 'account-5000', debit: '0.00', credit: returnCost.toFixed(2), divisionId: sale.divisionId, memo: 'Reverse cost of goods sold' }
    ] : [])
  ];
  // Older workspaces can lack the standard contra-revenue account. Seed
  // only a missing system account inside the successful return transaction.
  await ensureSaleReturnAccount(database, session, now);
  await appendJournalEntry(database, session, { transactionId: draft.returnId, divisionId: sale.divisionId, occurredAt, description: `Sale return ${returnNumber} · ${sale.invoiceNumber}`, lines: journalLines });
  if (cashSession) await addCashSessionAmount(database, session, { sessionId: cashSession.id, actorId: actor.id, divisionId: sale.divisionId, deviceId: actor.deviceId || '', field: 'cashRefunds', amount: refundAmount.toFixed(2) });
  return { returnId: draft.returnId, returnNumber, refundAmount: refundAmount.toFixed(2), duplicate: false };
}

export function validateReturnDraft(value: unknown) { return saleReturnSchema.safeParse(value); }
