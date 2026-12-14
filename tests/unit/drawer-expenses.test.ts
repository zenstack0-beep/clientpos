import { randomUUID } from 'node:crypto';
import { Decimal128, MongoClient, type Db } from 'mongodb';
import { describe, expect, it, vi } from 'vitest';
import { readDrawerExpenses } from '@/modules/expenses/drawer-expenses';
import { readManualExpenses } from '@/modules/expenses/operating-expenses';

const filters = { from: '2026-12-14', to: '2026-12-14' };

describe('cash drawer expense reporting permissions', () => {
  it.each(['cashier', 'service_technician', 'farm_operator'])('rejects %s before reading any records', async role => {
    const collection = vi.fn();
    await expect(readDrawerExpenses({ collection } as unknown as Db, role, 'aquarium-shop', filters))
      .rejects.toThrow('EXPENSE_FORBIDDEN');
    expect(collection).not.toHaveBeenCalled();
  });
});

it.skipIf(process.env.BW_DRAWER_EXPENSE_TEST_MONGO !== '1')('reads only posted drawer expenses in the requested division and Colombo business day', async () => {
  const client = await MongoClient.connect('mongodb://127.0.0.1:29463/?directConnection=true', { serverSelectionTimeoutMS: 3000 });
  const db = client.db('blue_water_qa_drawer_expense_' + randomUUID().replaceAll('-', ''));
  const d = Decimal128.fromString;
  try {
    await db.collection('cash_sessions').insertMany([
      { id: 'shop-session', divisionId: 'aquarium-shop', registerName: 'QA Shop counter', cashierName: 'QA Cashier', status: 'closed' },
      { id: 'farm-session', divisionId: 'fish-farm', registerName: 'QA Farm counter', cashierName: 'QA Cashier', status: 'open' }
    ]);
    const entry = (id: string, sessionId: string, kind: string, amount: string, date: string) =>
      ({id, sessionId, kind, amount: d(amount), occurredAt: new Date(date), note: id});
    await db.collection('cash_entries').insertMany([
      entry('before Colombo day', 'shop-session', 'expense', '500', '2026-12-13T18:29:59.999Z'),
      entry('first expense', 'shop-session', 'expense', '14.54', '2026-12-13T18:30:00Z'),
      entry('last expense', 'shop-session', 'expense', '15.47', '2026-12-14T18:29:59.999Z'),
      entry('after Colombo day', 'shop-session', 'expense', '500', '2026-12-14T18:30:00Z'),
      entry('not an expense', 'shop-session', 'cash_out', '500', '2026-12-14T03:00:00Z'),
      entry('farm expense', 'farm-session', 'expense', '40', '2026-12-14T08:00:00Z'),
      entry('missing historical session', 'orphan-session', 'expense', '500', '2026-12-14T08:00:00Z')
    ]);
    await db.collection<{ _id: string } & Record<string, unknown>>('operating_expenses').insertOne({
      _id: 'manual-test-expense', divisionId: 'aquarium-shop', expenseDate: '2026-12-14', categoryId: 'other', amount: d('60.00')
    });

    const shop = await readDrawerExpenses(db, 'accountant', 'aquarium-shop', filters);
    expect(shop.amount).toBe('30.01');
    expect(shop.paging.total).toBe(2);
    expect(shop.rows.map(row => [row.id, row.date, row.register, row.recordedBy])).toEqual([
      ['last expense', '2026-12-14', 'QA Shop counter', 'QA Cashier'],
      ['first expense', '2026-12-14', 'QA Shop counter', 'QA Cashier']
    ]);
    expect((await readDrawerExpenses(db, 'owner', 'fish-farm', filters)).amount).toBe('40.00');
    expect(await readDrawerExpenses(db, 'owner', 'aquarium-service', filters)).toMatchObject({ amount: '0.00', rows: [] });
    expect((await readManualExpenses(db, 'accountant', { ...filters, division: 'aquarium-shop', category: '' }, '1')).amount).toBe('60.00');
    expect(await db.collection('journal_entries').countDocuments()).toBe(0);
    expect(await db.collection('cash_entries').countDocuments()).toBe(7);
  } finally {
    await db.dropDatabase();
    await client.close();
  }
});
