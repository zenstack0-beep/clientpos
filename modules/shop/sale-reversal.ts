import { createHash, randomUUID } from 'node:crypto';
import Decimal from 'decimal.js';
import { Decimal128, type ClientSession, type Db } from 'mongodb';
import { hasPermission } from '@/lib/auth/permissions';
import { decimal } from '@/lib/financial/decimal';
import type { SaleReversalDraft } from '@/lib/validation/sale-reversal';
import { addCashSessionAmount, expectedCash, findOpenCashSession } from '@/modules/accounting/cash-sessions';
import { appendJournalEntry } from '@/modules/accounting/ledger';

const divisionId = 'aquarium-shop';
const decimal128 = (value: Decimal, precision = 2) => Decimal128.fromString(value.toFixed(precision));
type Actor = { id: string; role: string; deviceId?: string };
type Kind = 'void' | 'adjust';
type ReversalRequest = SaleReversalDraft & { saleId: string; kind: Kind; replacementSaleId?: string };
type ReversalLink = { reversalId: string; kind: Kind; replacementSaleId?: string; occurredAt: Date };
type ReversalRow = ReversalLink & { _id: string; requestHash: string; saleId: string; invoiceNumber: string; actorId: string; cashAmount: Decimal128; dueAmount: Decimal128; advanceAmount?: Decimal128 };
type OriginalLine = {
  productId: string; unitId: string; trackStock: boolean; quantity: Decimal128; netAmount: Decimal128;
  stockUnitCost: Decimal128; costOfGoodsSold: Decimal128;
};
type OriginalSale = {
  id: string; invoiceNumber: string; revision: number; divisionId: string; locationId: string; cashSessionId?: string | null;
  customerId?: string | null; serviceJobId?: string; status?: string; void?: boolean; reversal?: ReversalLink;
  items: OriginalLine[]; totalAmount: Decimal128; paidAmount: Decimal128; dueAmount: Decimal128; costOfGoodsSold: Decimal128;
  payments: Array<{ method: string; status: string; amount: Decimal128 }>;
};
type JournalLine = { accountId: string; divisionId: string; debit: Decimal128; credit: Decimal128; memo?: string };

export function canReverseShopSale(role: string) {
  return (role === 'owner' || role === 'manager') && hasPermission(role, 'sales.refund');
}

function error(code: string): never { throw new Error(code); }

function exactAmount(raw: unknown, precision = 2): Decimal {
  if (!(raw instanceof Decimal128)) return error('REVERSAL_SNAPSHOT_UNAVAILABLE');
  try {
    const value = decimal(raw.toString());
    if (value.lt(0) || value.decimalPlaces() > precision) return error('REVERSAL_SNAPSHOT_UNAVAILABLE');
    return value;
  } catch {
    return error('REVERSAL_SNAPSHOT_UNAVAILABLE');
  }
}

function reply(row: ReversalRow, duplicate: boolean) {
  return {
    reversalId: row.reversalId, saleId: row.saleId, invoiceNumber: row.invoiceNumber,
    cashAmount: row.cashAmount.toString(), dueAmount: row.dueAmount.toString(), advanceAmount: row.advanceAmount?.toString() || '0.00', kind: row.kind,
    ...(row.replacementSaleId && { replacementSaleId: row.replacementSaleId }), duplicate
  };
}

/** Atomically add an audited reversal. Never edits the original amounts, items or journals. */
export async function reverseShopSaleInTransaction(database: Db, session: ClientSession, actor: Actor, draft: ReversalRequest, options?: { settleDrawerWithReplacement: true }) {
  if (!session.inTransaction()) return error('REVERSAL_REQUIRES_TRANSACTION');
  if (!canReverseShopSale(actor.role)) return error('REVERSAL_FORBIDDEN');
  if ((draft.kind !== 'adjust' && draft.kind !== 'void') || (draft.kind === 'adjust') !== !!draft.replacementSaleId
    || draft.replacementSaleId === draft.saleId || draft.reversalId === draft.saleId || draft.reversalId === draft.replacementSaleId) return error('REVERSAL_INVALID');

  const requestHash = createHash('sha256').update(JSON.stringify([draft.saleId, draft.kind, draft.replacementSaleId || '', draft.reason, draft.cashSessionId || ''])).digest('hex');
  const reversals = database.collection<ReversalRow>('sale_reversals');
  const existing = await reversals.findOne({ _id: draft.reversalId }, { session });
  if (existing) {
    if (existing.actorId !== actor.id || existing.requestHash !== requestHash) return error('REVERSAL_ID_CONFLICT');
    return reply(existing, true);
  }
  const sales = database.collection<OriginalSale>('sales');
  const sale = await sales.findOne({ id: draft.saleId, divisionId }, { session });
  if (!sale || sale.serviceJobId) return error('REVERSAL_SALE_NOT_FOUND');
  if (sale.reversal || sale.void || sale.status === 'void') return error('REVERSAL_ALREADY_REVERSED');
  if ((sale.status && !['posted', 'done', 'completed'].includes(sale.status)) || !Number.isSafeInteger(sale.revision) || sale.revision < 1 || !sale.invoiceNumber || !sale.locationId || !Array.isArray(sale.items) || !sale.items.length || sale.items.length > 100 || !Array.isArray(sale.payments)) return error('REVERSAL_SNAPSHOT_UNAVAILABLE');
  const now = new Date();
  const link: ReversalLink = { reversalId: draft.reversalId, kind: draft.kind, ...(draft.replacementSaleId && { replacementSaleId: draft.replacementSaleId }), occurredAt: now };

  // Lock the invoice before inspecting returns. A concurrent return takes the same lock.
  const marked = await sales.updateOne(
    { id: sale.id, divisionId, reversal: { $exists: false }, void: { $ne: true }, status: { $ne: 'void' } },
    { $set: { status: 'void', void: true, reversal: link, updatedAt: now }, $inc: { revision: 1 } }, { session }
  );
  if (marked.matchedCount !== 1) return error('REVERSAL_ALREADY_REVERSED');
  if (await database.collection('sale_returns').findOne({ saleId: sale.id }, { session, projection: { _id: 1 } })) return error('REVERSAL_HAS_RETURNS');
  if (await database.collection('payment_allocations').findOne({ saleId: sale.id }, { session, projection: { _id: 1 } })) return error('REVERSAL_HAS_LATER_PAYMENTS');
  if (await database.collection('journal_entries').findOne({ transactionId: draft.reversalId }, { session, projection: { _id: 1 } })) return error('REVERSAL_ID_CONFLICT');

  const total = exactAmount(sale.totalAmount), paid = exactAmount(sale.paidAmount), due = exactAmount(sale.dueAmount), saleCost = exactAmount(sale.costOfGoodsSold);
  if (!total.gt(0) || !paid.plus(due).eq(total)) return error('REVERSAL_SNAPSHOT_UNAVAILABLE');
  // External methods have no integrated reversal/confirmation; do not declare a refund for those.
  if (sale.payments.some(payment => !(payment.method === 'cash' && payment.status === 'recorded') && !(payment.method === 'customer_advance' && payment.status === 'allocated'))) return error('REVERSAL_UNSUPPORTED_TENDER');
  const totalTender = (method: string) => sale.payments.filter(payment => payment.method === method).reduce((sum, payment) => sum.plus(exactAmount(payment.amount)), new Decimal(0));
  const cash = totalTender('cash'), advance = totalTender('customer_advance');
  if (!cash.plus(advance).eq(paid) || ((due.gt(0) || advance.gt(0)) && !sale.customerId)) return error('REVERSAL_SNAPSHOT_UNAVAILABLE');
  if (cash.gt(0)) {
    if (!sale.cashSessionId || !draft.cashSessionId || !actor.deviceId) return error('REVERSAL_DRAWER_REQUIRED');
    // Refund through today's authorized drawer at the sale location. Never change a historical drawer.
    const drawer = await findOpenCashSession(database, session, actor.id, draft.cashSessionId, divisionId, actor.deviceId);
    if (!drawer || drawer.locationId !== sale.locationId) return error('REVERSAL_DRAWER_REQUIRED');
    // Adjustments can offset the reversal with the cash posted by the replacement
    // in this same transaction. A standalone void still needs the full refund.
    if (!(draft.kind === 'adjust' && options?.settleDrawerWithReplacement)) {
      const running = await database.collection<Parameters<typeof expectedCash>[0]>('cash_sessions').findOne({ id: drawer.id }, { session });
      if (!running || decimal(expectedCash(running)).lt(cash)) return error('REVERSAL_DRAWER_INSUFFICIENT');
    }
  } else if (draft.cashSessionId || sale.cashSessionId) return error('REVERSAL_SNAPSHOT_UNAVAILABLE');

  const journal = await database.collection<{ immutable: boolean; divisionId: string; lines: JournalLine[] }>('journal_entries').findOne({ transactionId: sale.id }, { session });
  if (!journal || !journal.immutable || journal.divisionId !== divisionId || !Array.isArray(journal.lines) || !journal.lines.length) return error('REVERSAL_JOURNAL_UNAVAILABLE');
  const expected = new Map<string, Decimal>([['account-4000', total.negated()]]);
  if (cash.gt(0)) expected.set('account-1000', cash);
  if (due.gt(0)) expected.set('account-1100', due);
  if (advance.gt(0)) expected.set('account-2100', advance);
  if (saleCost.gt(0)) { expected.set('account-5000', saleCost); expected.set('account-1200', saleCost.negated()); }
  const recorded = new Map<string, Decimal>();
  const inverse = journal.lines.map(line => {
    const debit = exactAmount(line.debit), credit = exactAmount(line.credit);
    if (line.divisionId !== divisionId || !expected.has(line.accountId) || (debit.gt(0) === credit.gt(0))) return error('REVERSAL_JOURNAL_UNAVAILABLE');
    recorded.set(line.accountId, (recorded.get(line.accountId) || new Decimal(0)).plus(debit).minus(credit));
    return { accountId: line.accountId, divisionId, debit: credit.toFixed(2), credit: debit.toFixed(2), memo: 'Reverse ' + (line.memo || line.accountId) };
  });
  if ([...expected].some(([account, amount]) => !recorded.get(account)?.eq(amount))) return error('REVERSAL_JOURNAL_UNAVAILABLE');

  let trackedCost = new Decimal(0), itemTotal = new Decimal(0);
  const catalog = await database.collection<{ _id: string; units: Array<{ id: string; precision: number }> }>('catalog_config').findOne({ _id: 'main' }, { session });
  const stock = database.collection<{ _id: string; onHand: Decimal128; stockValue?: Decimal128; weightedAverageCost?: Decimal128; revision?: number }>('stock_balances');
  const movements = database.collection('inventory_movements');
  const issues = await movements.find({ operationId: sale.id, sourceType: 'sale', sourceId: sale.id, divisionId, locationId: sale.locationId, kind: 'issue' }, { session }).toArray();
  let trackedLines = 0;
  for (const [index, item] of sale.items.entries()) {
    if (typeof item.trackStock !== 'boolean' || !item.productId) return error('REVERSAL_SNAPSHOT_UNAVAILABLE');
    const amount = exactAmount(item.quantity, 3), cost = exactAmount(item.costOfGoodsSold), unitCost = exactAmount(item.stockUnitCost, 8);
    itemTotal = itemTotal.plus(exactAmount(item.netAmount));
    if (!amount.gt(0)) return error('REVERSAL_SNAPSHOT_UNAVAILABLE');
    if (!item.trackStock) {
      if (cost.gt(0) || unitCost.gt(0)) return error('REVERSAL_SNAPSHOT_UNAVAILABLE');
      continue;
    }
    trackedLines++;
    const precision = catalog?.units.find(unit => unit.id === item.unitId)?.precision;
    if (precision === undefined || !Number.isInteger(precision) || precision < 0 || precision > 3 || amount.decimalPlaces() > precision) return error('REVERSAL_SNAPSHOT_UNAVAILABLE');
    const product = await database.collection('products').findOne({ id: item.productId, unitId: item.unitId, trackStock: true }, { session, projection: { _id: 1 } });
    if (!product) return error('REVERSAL_STOCK_UNAVAILABLE');
    const lines = issues.filter(issue => issue.lineId === String(index) && issue.productId === item.productId);
    if (lines.length !== 1 || !(lines[0].quantityDelta instanceof Decimal128) || !decimal(lines[0].quantityDelta.toString()).eq(amount.negated())
      || !exactAmount(lines[0].totalCost).eq(cost) || !exactAmount(lines[0].unitCost, 8).eq(unitCost)) return error('REVERSAL_SNAPSHOT_UNAVAILABLE');
    const balanceId = item.productId + '|' + sale.locationId;
    const balance = await stock.findOne({ _id: balanceId }, { session });
    if (!balance || !Number.isSafeInteger(balance.revision)) return error('REVERSAL_STOCK_UNAVAILABLE');
    const oldQty = exactAmount(balance.onHand, precision);
    const oldValue = balance.stockValue === undefined && oldQty.isZero() ? new Decimal(0) : exactAmount(balance.stockValue);
    if (oldQty.gt(0)) exactAmount(balance.weightedAverageCost, 8);
    else if (oldValue.gt(0)) return error('REVERSAL_STOCK_UNAVAILABLE');
    const newQty = oldQty.plus(amount), newValue = oldValue.plus(cost);
    await stock.updateOne({ _id: balanceId }, { $set: {
      onHand: decimal128(newQty, precision), stockValue: decimal128(newValue),
      weightedAverageCost: decimal128(newValue.div(newQty), 8), updatedAt: now
    }, $inc: { revision: 1 } }, { session });
    await movements.insertOne({
      id: randomUUID(), operationId: draft.reversalId, lineId: String(index), productId: item.productId,
      divisionId, locationId: sale.locationId, kind: 'return', quantityDelta: decimal128(amount, precision), unitCost: decimal128(unitCost, 8),
      totalCost: decimal128(cost), sourceType: 'sale-reversal', sourceId: sale.id, occurredAt: now, createdAt: now
    }, { session });
    trackedCost = trackedCost.plus(cost);
  }
  if (!itemTotal.eq(total) || !trackedCost.eq(saleCost) || trackedLines !== issues.length) return error('REVERSAL_SNAPSHOT_UNAVAILABLE');

  if (due.gt(0) || advance.gt(0)) {
    // The same customer row serializes later allocations and restoration of internal advance.
    const changed = await database.collection('customer_balances').updateOne(
      { customerId: sale.customerId, ...(due.gt(0) ? { balance: { $gte: decimal128(due) } } : {}), ...(advance.gt(0) ? { advance: { $type: 'decimal' as const } } : {}) },
      { $inc: { ...(due.gt(0) ? { balance: decimal128(due.negated()) } : {}), ...(advance.gt(0) ? { advance: decimal128(advance) } : {}) }, $set: { updatedAt: now } }, { session }
    );
    if (changed.matchedCount !== 1) return error('REVERSAL_CUSTOMER_BALANCE_UNAVAILABLE');
  }
  if (cash.gt(0) && draft.cashSessionId) await addCashSessionAmount(database, session, {
    sessionId: draft.cashSessionId, actorId: actor.id, divisionId, deviceId: actor.deviceId || '', field: 'cashRefunds', amount: cash.toFixed(2)
  });
  const inverseEntry = await appendJournalEntry(database, session, { transactionId: draft.reversalId, divisionId, occurredAt: now,
    description: (draft.kind === 'adjust' ? 'Reverse for replacement ' : 'Void ') + sale.invoiceNumber, lines: inverse });
  if (!inverseEntry.inserted) return error('REVERSAL_ID_CONFLICT');
  const row = { _id: draft.reversalId, ...link, requestHash, saleId: sale.id, invoiceNumber: sale.invoiceNumber,
    divisionId, locationId: sale.locationId, customerId: sale.customerId || null, actorId: actor.id, reason: draft.reason,
    cashSessionId: draft.cashSessionId || null, originalCashSessionId: sale.cashSessionId || null, cashAmount: decimal128(cash), dueAmount: decimal128(due), advanceAmount: decimal128(advance), originalJournalId: journal._id,
    reversalJournalId: inverseEntry.entryId, createdAt: now };
  await reversals.insertOne(row, { session });
  return reply(row, false);
}

const failures: Record<string, [string, number]> = {
  REVERSAL_FORBIDDEN: ['Only shop owners and managers may reverse an invoice.', 403],
  REVERSAL_SALE_NOT_FOUND: ['The original shop invoice was not found.', 404],
  REVERSAL_INVALID: ['Check the invoice reversal details.', 400],
  REVERSAL_ALREADY_REVERSED: ['The original invoice is already voided or adjusted.', 409],
  REVERSAL_ID_CONFLICT: ['This reversal ID already belongs to another operation.', 409],
  REVERSAL_HAS_RETURNS: ['Invoices with prior returns cannot be voided or adjusted.', 409],
  REVERSAL_HAS_LATER_PAYMENTS: ['Invoices with later payments must be reconciled before correction.', 409],
  REVERSAL_UNSUPPORTED_TENDER: ['Card, bank transfer and cheque sales require a separate reconciliation. Use Return items to record an eligible refund.', 409],
  REVERSAL_DRAWER_REQUIRED: ['Open your authorized cash drawer at the sale location to record an actual cash refund.', 409],
  REVERSAL_DRAWER_INSUFFICIENT: ['The selected drawer does not have enough recorded cash for this refund.', 409],
  REVERSAL_STOCK_UNAVAILABLE: ['The stock history cannot be reconciled automatically. No changes were recorded.', 409],
  REVERSAL_SNAPSHOT_UNAVAILABLE: ['This invoice is missing a supported accounting or stock snapshot. No changes were recorded.', 409],
  REVERSAL_JOURNAL_UNAVAILABLE: ['The original journal cannot be reconciled automatically. No changes were recorded.', 409],
  REVERSAL_CUSTOMER_BALANCE_UNAVAILABLE: ['The customer balance needs reconciliation before reversing this invoice.', 409],
  CASH_SESSION_UNAVAILABLE: ['The cash session is closed or unavailable.', 409],
  CASH_SESSION_DEVICE_MISMATCH: ['Use the browser registered to the cash session.', 409],
  'Journal references a missing or inactive account.': ['The accounting entries need review before this invoice can be reversed.', 409]
};

export function saleReversalFailure(cause: unknown): [string, number] {
  const code = cause instanceof Error ? cause.message : '';
  if ((cause as { code?: number } | null)?.code === 11000) return failures.REVERSAL_ID_CONFLICT;
  return failures[code] || ['The reversal could not be completed. No changes were recorded.', 500];
}
