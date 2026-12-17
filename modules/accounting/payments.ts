import { createHash, randomUUID } from 'node:crypto';
import Decimal from 'decimal.js';
import { Decimal128, type ClientSession, type Db } from 'mongodb';
import { decimal, money } from '@/lib/financial/decimal';
import { appendJournalEntry } from './ledger';
import { addCashSessionAmount, findOpenCashSession } from './cash-sessions';
import { FARM_SALES_COLLECTION } from '@/modules/farm/sales';
import type { CustomerPaymentDraft, SupplierPaymentDraft } from '@/lib/validation/payment';

type PaymentActor = { id: string; role: string; deviceId?: string };
type PaymentAccount = 'account-1000' | 'account-1010' | 'account-1020';
type OpenInvoice = { id: string; divisionId: string; dueAmount: Decimal128; occurredAt: Date; createdAt: Date };
type CashPaymentDraft = { cashSessionId?: string; method: 'cash' | 'card' | 'bank_transfer'; divisionId: string };

const cashAccount: Record<'cash' | 'card' | 'bank_transfer', PaymentAccount> = { cash: 'account-1000', card: 'account-1020', bank_transfer: 'account-1010' };
const hash = (value: object) => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const amountText = (value: Decimal) => money(value).toFixed(2);

async function resolveCashSession(database: Db, session: ClientSession, actor: PaymentActor, draft: CashPaymentDraft) {
  if (draft.method !== 'cash') {
    if (draft.cashSessionId) throw new Error('CASH_SESSION_METHOD_MISMATCH');
    return null;
  }
  if (!draft.cashSessionId) throw new Error('CASH_SESSION_REQUIRED');
  const cashSession = await findOpenCashSession(database, session, actor.id, draft.cashSessionId, draft.divisionId, actor.deviceId || '');
  if (!cashSession) throw new Error('CASH_SESSION_UNAVAILABLE');
  return cashSession;
}

async function nextNumber(database: Db, session: ClientSession, prefix: string, date: Date) {
  const year = date.getUTCFullYear(), id = `${prefix}-${year}`;
  const counters = database.collection<{ _id: string; value: number; createdAt?: Date }>('document_counters');
  await counters.updateOne({ _id: id }, { $inc: { value: 1 }, $setOnInsert: { createdAt: new Date() } }, { upsert: true, session });
  const counter = await counters.findOne({ _id: id }, { session });
  if (!counter) throw new Error('RECEIPT_NUMBER_UNAVAILABLE');
  return `${prefix === 'customer-receipts' ? 'BWCR' : 'BWSR'}-${year}-${String(counter.value).padStart(6, '0')}`;
}

async function allocateOldest(database: Db, session: ClientSession, options: {
  collection: 'sales' | 'purchases'; allocationCollection: 'payment_allocations' | 'supplier_payment_allocations';
  entityField: 'customerId' | 'supplierId'; entityId: string; divisionId: string; paymentId: string; amount: Decimal
}) {
  const zero = Decimal128.fromString('0.00');
  const invoices = await database.collection<OpenInvoice & Record<string, unknown>>(options.collection).find({
    [options.entityField]: options.entityId, divisionId: options.divisionId, dueAmount: { $gt: zero }, void: { $ne: true }, status: { $ne: 'void' },
    ...(options.collection === 'sales' ? { reversal: { $exists: false } } : {})
  }, { session, projection: { _id: 0, id: 1, divisionId: 1, dueAmount: 1, occurredAt: 1, createdAt: 1 }, sort: { occurredAt: 1, createdAt: 1 } }).toArray();
  if (options.collection === 'sales' && options.divisionId === 'fish-farm') {
    // The Farm records have their own inventory workflow but share customer receivables.
    // Keep pre-existing Farm invoices eligible without double-counting a shared sale id.
    const legacyIds = new Set(invoices.map(invoice => invoice.id));
    const farmInvoices = await database.collection<OpenInvoice>(FARM_SALES_COLLECTION).find({
      customerId: options.entityId, divisionId: 'fish-farm', paymentMethod: 'credit',
      dueAmount: { $gt: zero }
    }, { session, projection: { _id: 0, id: 1, dueAmount: 1, occurredAt: 1, createdAt: 1 } }).toArray();
    invoices.push(...farmInvoices.filter(invoice => !legacyIds.has(invoice.id)));
    invoices.sort((a, b) => +a.occurredAt - +b.occurredAt ||
      +(a.createdAt ?? a.occurredAt) - +(b.createdAt ?? b.occurredAt) || a.id.localeCompare(b.id));
  }
  if (!invoices.length) return { allocations: [] as Array<{ invoiceId: string; amount: string }>, totalOpen: new Decimal(0) };
  const ids = invoices.map(invoice => invoice.id);
  const previous = await database.collection<{ paymentId: string; saleId?: string; purchaseId?: string; amount: Decimal128 }>(options.allocationCollection).find({
    [options.collection === 'sales' ? 'saleId' : 'purchaseId']: { $in: ids },
    ...(options.collection === 'sales' && options.divisionId === 'fish-farm' ? { divisionId: 'fish-farm', customerId: options.entityId } : {})
  }, { session }).toArray();
  const allocations: Array<{ invoiceId: string; amount: string }> = [];
  let totalOpen = new Decimal(0), remaining = options.amount;
  for (const invoice of invoices) {
    const invoiceId = invoice.id;
    const allocated = previous.filter(row => (options.collection === 'sales' ? row.saleId : row.purchaseId) === invoiceId)
      .reduce((sum, row) => sum.plus(row.amount.toString()), new Decimal(0));
    const open = Decimal.max(0, decimal(invoice.dueAmount.toString()).minus(allocated));
    totalOpen = totalOpen.plus(open);
    if (remaining.lte(0) || open.lte(0)) continue;
    const applied = Decimal.min(remaining, open);
    const allocation = { invoiceId, amount: amountText(applied) };
    allocations.push(allocation);
    remaining = remaining.minus(applied);
    const key = options.collection === 'sales' ? { saleId: invoiceId } : { purchaseId: invoiceId };
    await database.collection(options.allocationCollection).insertOne({ id: randomUUID(), paymentId: options.paymentId, ...key,
      [options.entityField]: options.entityId, divisionId: options.divisionId, amount: Decimal128.fromString(allocation.amount), createdAt: new Date() }, { session });
  }
  return { allocations, totalOpen };
}

export async function createCustomerPaymentInTransaction(database: Db, session: ClientSession, actor: PaymentActor, draft: CustomerPaymentDraft) {
  const payments = database.collection('customer_payments'), paymentHash = hash(draft);
  const duplicate = await payments.findOne<{ id: string; payloadHash: string; createdByUserId: string; receiptNumber: string; amount: Decimal128 }>({ id: draft.paymentId }, { session });
  if (duplicate) {
    if (duplicate.payloadHash !== paymentHash || duplicate.createdByUserId !== actor.id) throw new Error('PAYMENT_ID_CONFLICT');
    return { paymentId: duplicate.id, receiptNumber: duplicate.receiptNumber, amount: duplicate.amount.toString(), duplicate: true };
  }
  if (!await database.collection('divisions').findOne({ id: draft.divisionId, active: true }, { session, projection: { _id: 0, id: 1 } })) throw new Error('DIVISION_UNAVAILABLE');
  const customer = await database.collection<{ id: string; name: string; active: boolean }>('customers').findOne({ id: draft.customerId }, { session, projection: { _id: 0, id: 1, name: 1, active: 1 } });
  if (!customer) throw new Error('CUSTOMER_UNAVAILABLE');
  const cashSession = await resolveCashSession(database, session, actor, draft);
  const occurredAt = new Date(draft.occurredAt || Date.now()), now = new Date();
  const paymentAmount = money(draft.amount);
  const currentBalance = await database.collection<{ customerId: string; balance: Decimal128; advance?: Decimal128 }>('customer_balances').findOne({ customerId: customer.id }, { session });
  const requested = await allocateOldest(database, session, { collection: 'sales', allocationCollection: 'payment_allocations', entityField: 'customerId', entityId: customer.id, divisionId: draft.divisionId, paymentId: draft.paymentId, amount: paymentAmount });
  const projectedDue = decimal(currentBalance?.balance?.toString() || '0');
  const applied = Decimal.min(paymentAmount, requested.totalOpen, projectedDue);
  if (customer.active !== true && applied.lt(paymentAmount)) throw new Error('ARCHIVED_CUSTOMER_PAYMENT_EXCEEDS_DUE');
  const advance = money(paymentAmount.minus(applied));
  if (applied.lt(requested.allocations.reduce((sum, row) => sum.plus(row.amount), new Decimal(0)))) throw new Error('CUSTOMER_LEDGER_RECONCILIATION_REQUIRED');
  await database.collection('customer_balances').updateOne({ customerId: customer.id }, {
    $setOnInsert: { customerId: customer.id, createdAt: now },
    $inc: { balance: Decimal128.fromString(applied.negated().toFixed(2)), advance: Decimal128.fromString(advance.toFixed(2)) }, $set: { updatedAt: now }
  }, { upsert: true, session });
  const receiptNumber = await nextNumber(database, session, 'customer-receipts', occurredAt);
  await payments.insertOne({ id: draft.paymentId, receiptNumber, payloadHash: paymentHash, customerId: customer.id, customerName: customer.name,
    divisionId: draft.divisionId, ...(cashSession ? { cashSessionId: cashSession.id } : {}), amount: Decimal128.fromString(paymentAmount.toFixed(2)), appliedAmount: Decimal128.fromString(applied.toFixed(2)),
    advanceAmount: Decimal128.fromString(advance.toFixed(2)), allocations: requested.allocations.map(row => ({ saleId: row.invoiceId, amount: Decimal128.fromString(row.amount) })),
    method: draft.method, status: draft.method === 'cash' ? 'recorded' : 'unverified', originMode: draft.originMode, notes: draft.notes,
    createdByUserId: actor.id, occurredAt, createdAt: now }, { session });
  const lines = [
    { accountId: cashAccount[draft.method], debit: paymentAmount.toFixed(2), credit: '0.00', divisionId: draft.divisionId, memo: draft.method },
    ...(applied.gt(0) ? [{ accountId: 'account-1100', debit: '0.00', credit: applied.toFixed(2), divisionId: draft.divisionId, memo: 'Receivable settled' }] : []),
    ...(advance.gt(0) ? [{ accountId: 'account-2100', debit: '0.00', credit: advance.toFixed(2), divisionId: draft.divisionId, memo: 'Customer advance' }] : [])
  ];
  await appendJournalEntry(database, session, { transactionId: draft.paymentId, divisionId: draft.divisionId, occurredAt, description: `Customer receipt ${receiptNumber}`, lines });
  if (cashSession) await addCashSessionAmount(database, session, { sessionId: cashSession.id, actorId: actor.id, divisionId: draft.divisionId, deviceId: actor.deviceId || '', field: 'cashReceipts', amount: paymentAmount.toFixed(2) });
  return { paymentId: draft.paymentId, receiptNumber, amount: paymentAmount.toFixed(2), appliedAmount: applied.toFixed(2), advanceAmount: advance.toFixed(2), duplicate: false };
}

export async function createSupplierPaymentInTransaction(database: Db, session: ClientSession, actor: PaymentActor, draft: SupplierPaymentDraft) {
  const payments = database.collection('supplier_payments'), paymentHash = hash(draft);
  const duplicate = await payments.findOne<{ id: string; payloadHash: string; createdByUserId: string; receiptNumber: string; amount: Decimal128 }>({ id: draft.paymentId }, { session });
  if (duplicate) {
    if (duplicate.payloadHash !== paymentHash || duplicate.createdByUserId !== actor.id) throw new Error('PAYMENT_ID_CONFLICT');
    return { paymentId: duplicate.id, receiptNumber: duplicate.receiptNumber, amount: duplicate.amount.toString(), duplicate: true };
  }
  if (!await database.collection('divisions').findOne({ id: draft.divisionId, active: true }, { session, projection: { _id: 0, id: 1 } })) throw new Error('DIVISION_UNAVAILABLE');
  const supplier = await database.collection<{ id: string; name: string; active: boolean }>('suppliers').findOne({ id: draft.supplierId, active: true }, { session, projection: { _id: 0, id: 1, name: 1, active: 1 } });
  if (!supplier) throw new Error('SUPPLIER_UNAVAILABLE');
  const cashSession = await resolveCashSession(database, session, actor, draft);
  const occurredAt = new Date(draft.occurredAt || Date.now()), now = new Date();
  const paymentAmount = money(draft.amount);
  const currentBalance = await database.collection<{ supplierId: string; balance: Decimal128; advance?: Decimal128 }>('supplier_balances').findOne({ supplierId: supplier.id }, { session });
  const requested = await allocateOldest(database, session, { collection: 'purchases', allocationCollection: 'supplier_payment_allocations', entityField: 'supplierId', entityId: supplier.id, divisionId: draft.divisionId, paymentId: draft.paymentId, amount: paymentAmount });
  const projectedDue = decimal(currentBalance?.balance?.toString() || '0');
  const applied = Decimal.min(paymentAmount, requested.totalOpen, projectedDue);
  if (draft.applyToOpenPurchasesOnly && applied.lt(paymentAmount)) throw new Error('SUPPLIER_PAYMENT_EXCEEDS_DUE');
  const advance = money(paymentAmount.minus(applied));
  if (applied.lt(requested.allocations.reduce((sum, row) => sum.plus(row.amount), new Decimal(0)))) throw new Error('SUPPLIER_LEDGER_RECONCILIATION_REQUIRED');
  await database.collection('supplier_balances').updateOne({ supplierId: supplier.id }, {
    $setOnInsert: { supplierId: supplier.id, createdAt: now },
    $inc: { balance: Decimal128.fromString(applied.negated().toFixed(2)), advance: Decimal128.fromString(advance.toFixed(2)) }, $set: { updatedAt: now }
  }, { upsert: true, session });
  const receiptNumber = await nextNumber(database, session, 'supplier-receipts', occurredAt);
  await payments.insertOne({ id: draft.paymentId, receiptNumber, payloadHash: paymentHash, supplierId: supplier.id, supplierName: supplier.name,
    divisionId: draft.divisionId, ...(cashSession ? { cashSessionId: cashSession.id } : {}), amount: Decimal128.fromString(paymentAmount.toFixed(2)), appliedAmount: Decimal128.fromString(applied.toFixed(2)),
    advanceAmount: Decimal128.fromString(advance.toFixed(2)), allocations: requested.allocations.map(row => ({ purchaseId: row.invoiceId, amount: Decimal128.fromString(row.amount) })),
    method: draft.method, status: draft.method === 'cash' ? 'recorded' : 'unverified', originMode: draft.originMode, notes: draft.notes,
    createdByUserId: actor.id, occurredAt, createdAt: now }, { session });
  const lines = [
    ...(applied.gt(0) ? [{ accountId: 'account-2000', debit: applied.toFixed(2), credit: '0.00', divisionId: draft.divisionId, memo: 'Supplier payable settled' }] : []),
    ...(advance.gt(0) ? [{ accountId: 'account-1300', debit: advance.toFixed(2), credit: '0.00', divisionId: draft.divisionId, memo: 'Supplier advance' }] : []),
    { accountId: cashAccount[draft.method], debit: '0.00', credit: paymentAmount.toFixed(2), divisionId: draft.divisionId, memo: draft.method }
  ];
  await appendJournalEntry(database, session, { transactionId: draft.paymentId, divisionId: draft.divisionId, occurredAt, description: `Supplier payment ${receiptNumber}`, lines });
  if (cashSession) await addCashSessionAmount(database, session, { sessionId: cashSession.id, actorId: actor.id, divisionId: draft.divisionId, deviceId: actor.deviceId || '', field: 'cashPayments', amount: paymentAmount.toFixed(2) });
  return { paymentId: draft.paymentId, receiptNumber, amount: paymentAmount.toFixed(2), appliedAmount: applied.toFixed(2), advanceAmount: advance.toFixed(2), duplicate: false };
}
