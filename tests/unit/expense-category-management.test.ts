import { randomUUID } from 'node:crypto';
import { MongoClient } from 'mongodb';
import { expect, it } from 'vitest';
import { expenseCategoryCommandSchema, type ExpenseDivision } from '@/lib/validation/operating-expenses';
import { manageExpenseCategory, readExpenseCategories } from '@/modules/expenses/categories';
import { readManualExpenses, recordOperatingExpense } from '@/modules/expenses/operating-expenses';
import { readDivisionPerformance } from '@/modules/dashboard/division-performance';
import { parseOverviewRange } from '@/modules/dashboard/date-range';

const port = Number(process.env.BW_EXPENSE_CATEGORY_TEST_MONGO_PORT || 0);

it('keeps reserved category identities scoped and validated', () => {
  expect(expenseCategoryCommandSchema.safeParse({ divisionId: 'fish-farm', expectedRevision: 0, action: 'create', categoryId: 'salary', label: 'Salary' }).success).toBe(false);
  expect(expenseCategoryCommandSchema.safeParse({ divisionId: 'aquarium-shop', expectedRevision: 0, action: 'rename', categoryId: 'water', label: 'Water utilities' }).success).toBe(true);
});

it.runIf(port > 0)('manages categories for each division and preserves archived expense history and totals', async () => {
  const client = await MongoClient.connect('mongodb://127.0.0.1:' + port + '/?replicaSet=bwexpense', { serverSelectionTimeoutMS: 5000 });
  const db = client.db('bw_expense_category_test_' + randomUUID().replaceAll('-', ''));
  const owner = { id: 'qa-owner', name: 'QA Owner', role: 'owner' };
  const date = '2026-12-15';
  const now = new Date(date + 'T10:00:00Z');
  const period = parseOverviewRange(date, date, now)!;
  const divisions: ExpenseDivision[] = ['aquarium-shop', 'fish-farm', 'aquarium-service'];
  try {
    const entries = await Promise.all(divisions.map(async (division, index) => {
      const categoryId = 'custom-' + randomUUID().replaceAll('-', '');
      const submitted = { divisionId: division, categoryId, action: 'create' as const, label: 'QA expense', expectedRevision: 0 };
      const valid = expenseCategoryCommandSchema.parse(submitted);
      await expect(manageExpenseCategory(db, { ...owner, role: 'accountant' }, valid)).rejects.toThrow('EXPENSE_CATEGORY_FORBIDDEN');
      await expect(manageExpenseCategory(db, owner, { ...valid, label: 'Salary' })).rejects.toThrow('EXPENSE_CATEGORY_LINKED');
      const first = await manageExpenseCategory(db, owner, valid);
      expect(first.revision).toBe(1);
      await expect(manageExpenseCategory(db, owner, valid)).rejects.toThrow('EXPENSE_CATEGORY_STALE');
      const record = { eventId: randomUUID(), divisionId: division, categoryId, subcategoryId: '', expenseDate: date, amount: (11 + index).toFixed(2), reference: '', notes: '', notInPurchases: false };
      await recordOperatingExpense(db, owner, record, now);
      await manageExpenseCategory(db, owner, { ...valid, action: 'rename', label: 'QA expense renamed', expectedRevision: 1 });
      await manageExpenseCategory(db, owner, { ...valid, action: 'archive', label: undefined, expectedRevision: 2 });
      await expect(recordOperatingExpense(db, owner, { ...record, eventId: randomUUID() }, now)).rejects.toThrow('EXPENSE_CATEGORY_INVALID');
      expect((await recordOperatingExpense(db, owner, record, now)).duplicate).toBe(true);
      expect(await readManualExpenses(db, owner.role, { division, category: categoryId, from: date, to: date }, undefined)).toMatchObject({ amount: record.amount });
      expect((await readDivisionPerformance(db, division, period)).manualCategories).toContainEqual({ id: categoryId, label: 'QA expense renamed', amount: record.amount });
      await manageExpenseCategory(db, owner, { ...valid, action: 'restore', label: undefined, expectedRevision: 3 });
      expect((await readExpenseCategories(db, division)).categories.find(row => row.id === categoryId)).toMatchObject({ archived: false });
      expect((await recordOperatingExpense(db, owner, { ...record, eventId: randomUUID() }, now)).duplicate).toBe(false);
      return record;
    }));
    await expect(recordOperatingExpense(db, owner, { ...entries[0], eventId: randomUUID(), divisionId: 'fish-farm' }, now)).rejects.toThrow('EXPENSE_CATEGORY_INVALID');
  } finally { await db.dropDatabase().finally(() => client.close()); }
}, 20000);
