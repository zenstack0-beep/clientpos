import { createHash } from 'node:crypto';
import { Decimal128, MongoServerError, type Db, type Filter } from 'mongodb';
import { hasPermission } from '@/lib/auth/permissions';
import { money } from '@/lib/financial/decimal';
import { pagination } from '@/lib/pagination';
import { businessDateToday } from '@/lib/timezone';
import { readExpenseCategories } from './categories';
import { expenseDraftForCategories, expensePayloadSchema, type ExpenseDivision, type ExpenseDraft, type ExpenseFilters } from '@/lib/validation/operating-expenses';

export const OPERATING_EXPENSES_COLLECTION = 'operating_expenses';
type Actor = { id: string; name: string; role: string };
type ExpenseRow = {
  _id: string;
  divisionId: ExpenseDivision;
  categoryId: string;
  subcategoryId: string;
  expenseDate: string;
  amount: Decimal128;
  reference: string;
  notes: string;
  notInPurchases: boolean;
  createdByUserId: string;
  recordedBy: string;
  createdAt: Date;
  requestHash: string;
  voided?: { reason: string; by: string; byName: string; at: Date };
};

export function canReadOperatingExpenses(role: string) {
  return hasPermission(role, 'accounting.read');
}

export function canRecordOperatingExpenses(role: string) {
  return canReadOperatingExpenses(role) && hasPermission(role, 'accounting.post');
}

function publicExpense(row: ExpenseRow) {
  return {
    id: row._id, divisionId: row.divisionId, categoryId: row.categoryId, subcategoryId: row.subcategoryId,
    expenseDate: row.expenseDate, amount: money(row.amount.toString()).toFixed(2), reference: row.reference,
    notes: row.notes, recordedBy: row.recordedBy, voided: row.voided && { reason: row.voided.reason, byName: row.voided.byName, at: row.voided.at.toISOString() }
  };
}

export async function recordOperatingExpense(database: Db, actor: Actor, input: ExpenseDraft, now = new Date()) {
  if (!canRecordOperatingExpenses(actor.role)) throw new Error('EXPENSE_FORBIDDEN');
  const draft = expensePayloadSchema.parse(input);
  if (draft.expenseDate > businessDateToday(now)) throw new Error('EXPENSE_FUTURE_DATE');

  const amount = money(draft.amount).toFixed(2);
  const requestHash = createHash('sha256').update(JSON.stringify([
    draft.divisionId, draft.categoryId, draft.subcategoryId, draft.expenseDate, amount, draft.reference, draft.notes, draft.notInPurchases
  ])).digest('hex');
  const row: ExpenseRow = {
    _id: draft.eventId, divisionId: draft.divisionId, categoryId: draft.categoryId, subcategoryId: draft.subcategoryId,
    expenseDate: draft.expenseDate, amount: Decimal128.fromString(amount), reference: draft.reference, notes: draft.notes,
    notInPurchases: draft.notInPurchases, createdByUserId: actor.id, recordedBy: actor.name, createdAt: now, requestHash
  };
  // A retry of the same request is safe; this collection never modifies stock or ledgers.
  const expenses = database.collection<ExpenseRow>(OPERATING_EXPENSES_COLLECTION);
  const config = await readExpenseCategories(database, draft.divisionId);
  const validation = expenseDraftForCategories(config.categories).safeParse(draft);
  if (!validation.success) {
    const existing = await expenses.findOne({ _id: row._id, divisionId: row.divisionId });
    if (existing?.createdByUserId === actor.id && existing.requestHash === requestHash) return { expense: publicExpense(existing), duplicate: true };
    if (existing) throw new Error('EXPENSE_DUPLICATE_CONFLICT');
    throw new Error('EXPENSE_CATEGORY_INVALID:' + (validation.error.issues[0]?.message ?? 'Choose an active category.'));
  }
  try {
    await expenses.insertOne(row);
    return { expense: publicExpense(row), duplicate: false };
  } catch (error) {
    if (!(error instanceof MongoServerError) || error.code !== 11000) throw error;
    const existing = await expenses.findOne({ _id: row._id, divisionId: row.divisionId });
    if (!existing || existing.createdByUserId !== actor.id || existing.requestHash !== requestHash) throw new Error('EXPENSE_DUPLICATE_CONFLICT');
    return { expense: publicExpense(existing), duplicate: true };
  }
}

export async function readManualExpenses(database: Db, role: string, filters: ExpenseFilters, rawPage: string | string[] | undefined) {
  if (!canReadOperatingExpenses(role)) throw new Error('EXPENSE_FORBIDDEN');
  const dateRange = { ...(filters.from ? { $gte: filters.from } : {}), ...(filters.to ? { $lte: filters.to } : {}) };
  const match: Filter<ExpenseRow> = {
    divisionId: filters.division,
    ...(filters.category ? { categoryId: filters.category } : {}),
    ...(filters.from || filters.to ? { expenseDate: dateRange } : {})
  };
  const expenses = database.collection<ExpenseRow>(OPERATING_EXPENSES_COLLECTION);
  const [summary] = await expenses.aggregate<{ count: number; activeCount: number; amount: Decimal128 }>([
    { $match: match }, { $group: { _id: null, count: { $sum: 1 }, activeCount: { $sum: { $cond: [{ $ifNull: ['$voided', false] }, 0, 1] } }, amount: { $sum: { $cond: [{ $ifNull: ['$voided', false] }, 0, '$amount'] } } } }
  ]).toArray();
  const paging = pagination(rawPage, summary?.count ?? 0);
  const rows = summary ? await expenses.find(match, {
    sort: { expenseDate: -1, createdAt: -1, _id: -1 }, skip: paging.offset, limit: paging.pageSize
  }).toArray() : [];
  return { rows: rows.map(publicExpense), paging, activeCount: summary?.activeCount ?? 0, amount: money(summary?.amount.toString() ?? '0').toFixed(2) };
}
