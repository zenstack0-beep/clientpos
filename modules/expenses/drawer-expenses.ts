import type { Db, Decimal128, Document } from 'mongodb';
import { money } from '@/lib/financial/decimal';
import { pagination } from '@/lib/pagination';
import { businessDateFor } from '@/lib/timezone';
import type { ExpenseDivision } from '@/lib/validation/operating-expenses';
import { bookedDateFilter } from './linked-sources';
import { canReadOperatingExpenses } from './operating-expenses';

type DrawerExpense = {
  id: string;
  amount: Decimal128;
  note: string;
  occurredAt: Date;
  drawer: { registerName: string; cashierName: string };
};

export async function readDrawerExpenses(database: Db, role: string, divisionId: ExpenseDivision,
  filters: { from?: string; to?: string }, rawPage?: string | string[]) {
  if (!canReadOperatingExpenses(role)) throw new Error('EXPENSE_FORBIDDEN');

  const dates = bookedDateFilter(filters);
  // Cash entries did not store a division. Use the immutable session association,
  // not the register's current settings or the cashier's current division.
  const scope: Document[] = [
    { $match: { kind: 'expense', ...((filters.from || filters.to) ? { occurredAt: dates } : {}) } },
    { $lookup: {
      from: 'cash_sessions', localField: 'sessionId', foreignField: 'id',
      pipeline: [{ $match: { divisionId } }, { $project: { _id: 0, registerName: 1, cashierName: 1 } }],
      as: 'drawer'
    } },
    { $unwind: '$drawer' }
  ];

  const entries = database.collection('cash_entries');
  const opts = { maxTimeMS: 5000 };
  const summary = await entries.aggregate<{ count: number; amount: Decimal128 }>([
    ...scope, { $group: { _id: null, count: { $sum: 1 }, amount: { $sum: '$amount' } } }
  ], opts).next();
  const paging = pagination(rawPage, summary?.count ?? 0);
  const rows = summary ? await entries.aggregate<DrawerExpense>([
    ...scope, { $sort: { occurredAt: -1, _id: -1 } }, { $skip: paging.offset }, { $limit: paging.pageSize },
    { $project: { _id: 0, id: 1, amount: 1, note: 1, occurredAt: 1, drawer: 1 } }
  ], opts).toArray() : [];

  return {
    paging, amount: money(summary?.amount.toString() ?? '0').toFixed(2),
    rows: rows.map(row => ({
      id: row.id, amount: money(row.amount.toString()).toFixed(2),
      date: businessDateFor(row.occurredAt), note: row.note,
      register: row.drawer.registerName, recordedBy: row.drawer.cashierName
    }))
  };
}
