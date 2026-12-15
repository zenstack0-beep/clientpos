import { MongoServerError, type Db } from 'mongodb';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { EXPENSE_CATEGORY_COLLECTION } from '@/modules/expenses/categories';
import { POST } from '@/app/api/expenses/route';
import { getAuthenticatedUser } from '@/lib/auth/current-user';
import { expenseDraftSchema, expenseFiltersSchema } from '@/lib/validation/operating-expenses';
import { OPERATING_EXPENSES_COLLECTION, readManualExpenses, recordOperatingExpense } from '@/modules/expenses/operating-expenses';

vi.mock('@/lib/auth/current-user', () => ({ getAuthenticatedUser: vi.fn() }));

const actor = { id: 'owner-1', name: 'Synthetic owner', role: 'owner' };
const input = {
  eventId: '9718765f-157b-401d-9fa7-935afac1a415', expenseDate: '2026-12-09',
  divisionId: 'aquarium-shop', categoryId: 'municipal', subcategoryId: 'signboard', amount: '1245.5'
};
const draft = expenseDraftSchema.parse(input);
const clock = new Date('2026-12-08T20:00:00Z');
const url = 'https://blue-water.example/api/expenses';

function fakeMongo() {
  const rows = new Map<string, Record<string, unknown>>();
  const insertOne = vi.fn(async (row: Record<string, unknown> & { _id: string }) => {
    if (rows.has(row._id)) throw new MongoServerError({ code: 11000 });
    rows.set(row._id, row);
  });
  const findOne = vi.fn(async ({ _id, divisionId }: { _id: string; divisionId: string }) => {
    const row = rows.get(_id);
    return row?.divisionId === divisionId ? row : null;
  });
  const aggregate = vi.fn(() => ({ toArray: async () => [] }));
  const collection = vi.fn((name: string) => {
    if (name === EXPENSE_CATEGORY_COLLECTION) return { findOne: async () => null };
    if (name !== OPERATING_EXPENSES_COLLECTION) throw new Error('Unexpected collection');
    return { insertOne, findOne, aggregate };
  });
  return { database: { collection } as unknown as Db, collection, aggregate, rows };
}

function request(body: unknown, origin = 'https://blue-water.example') {
  return new Request(url, { method: 'POST', headers: { origin, 'content-type': 'application/json' }, body: JSON.stringify(body) });
}

beforeEach(() => vi.resetAllMocks());

describe('manual operating expenses', () => {
  it('limits categories and subcategories to the correct division', () => {
    expect(draft.subcategoryId).toBe('signboard');
    expect(expenseDraftSchema.safeParse({ ...input, subcategoryId: '' }).success).toBe(false);
    expect(expenseDraftSchema.safeParse({ ...input, subcategoryId: 'lime' }).success).toBe(false);
    expect(expenseDraftSchema.safeParse({ ...input, divisionId: 'fish-farm' }).success).toBe(false);
    expect(expenseDraftSchema.safeParse({ ...input, divisionId: 'fish-farm', categoryId: 'materials', subcategoryId: 'lime' }).success).toBe(true);
    expect(expenseDraftSchema.safeParse({ ...input, categoryId: 'water', subcategoryId: '' }).success).toBe(true);
    expect(expenseDraftSchema.safeParse({ ...input, categoryId: 'water' }).success).toBe(false);
  });

  it('rejects every linked category as a manual expense', () => {
    for (const divisionId of ['aquarium-shop', 'fish-farm', 'aquarium-service']) {
      for (const categoryId of ['salary', 'payroll', 'purchasing', 'diesel', 'transfer']) {
        expect(expenseDraftSchema.safeParse({ ...input, divisionId, categoryId, subcategoryId: '' }).success).toBe(false);
      }
    }
  });

  it('requires affirmative deduplication for Farm feed and fry', () => {
    for (const categoryId of ['feed', 'fish-fry']) {
      const farm = { ...input, divisionId: 'fish-farm', categoryId, subcategoryId: '' };
      expect(expenseDraftSchema.safeParse(farm).success).toBe(false);
      expect(expenseDraftSchema.safeParse({ ...farm, notInPurchases: true }).success).toBe(true);
    }
  });

  it('validates decimal money and actual business calendar dates', () => {
    for (const amount of ['0.00', '-5', '1.345', '1e5']) {
      expect(expenseDraftSchema.safeParse({ ...input, amount }).success).toBe(false);
    }
    expect(expenseDraftSchema.safeParse({ ...input, expenseDate: '2026-02-30' }).success).toBe(false);
    expect(expenseFiltersSchema.safeParse({ from: '2026-12-09', to: '2026-12-01' }).success).toBe(false);
    expect(expenseFiltersSchema.safeParse({ division: 'fish-farm', category: 'rent' }).success).toBe(false);
  });

  it('stores only a scoped decimal expense, with safe retry and no postings to other registers', async () => {
    const { database, rows, collection } = fakeMongo();
    const result = await recordOperatingExpense(database, actor, draft, clock);
    expect(result.expense.amount).toBe('1245.50');
    expect(result.duplicate).toBe(false);
    expect((await recordOperatingExpense(database, actor, { ...draft, amount: '1245.50' }, clock)).duplicate).toBe(true);
    await expect(recordOperatingExpense(database, actor, { ...draft, amount: '1500' }, clock)).rejects.toThrow('EXPENSE_DUPLICATE_CONFLICT');
    await expect(recordOperatingExpense(database, { ...actor, id: 'another-user' }, draft, clock)).rejects.toThrow('EXPENSE_DUPLICATE_CONFLICT');
    expect(rows.size).toBe(1);
    expect(rows.get(input.eventId)).toMatchObject({ divisionId: draft.divisionId, categoryId: draft.categoryId, createdByUserId: actor.id });
    expect(collection.mock.calls.flat()).toEqual(Array.from({ length: 4 }, () => [OPERATING_EXPENSES_COLLECTION, EXPENSE_CATEGORY_COLLECTION]).flat());
  });

  it('limits rows and totals to the accounting viewer’s selected division/category/date', async () => {
    const { database, collection, aggregate } = fakeMongo();
    const filters = expenseFiltersSchema.parse({ division: 'aquarium-service', category: 'maintenance', from: '2026-12-01', to: '2026-12-31' });
    await expect(readManualExpenses(database, 'service_technician', filters, undefined)).rejects.toThrow('EXPENSE_FORBIDDEN');
    await expect(recordOperatingExpense(database, actor, { ...draft, expenseDate: '2026-12-10' }, clock)).rejects.toThrow('EXPENSE_FUTURE_DATE');
    expect(collection).not.toHaveBeenCalled();
    expect((await readManualExpenses(database, 'accountant', filters, undefined)).amount).toBe('0.00');
    expect(aggregate).toHaveBeenCalledWith([
      { $match: { divisionId: 'aquarium-service', categoryId: 'maintenance', expenseDate: { $gte: '2026-12-01', $lte: '2026-12-31' } } },
      { $group: { _id: null, count: { $sum: 1 }, activeCount: { $sum: { $cond: [{ $ifNull: ['$voided', false] }, 0, 1] } }, amount: { $sum: { $cond: [{ $ifNull: ['$voided', false] }, 0, '$amount'] } } } }
    ]);
  });

  it('ignores cross-origin requests and rejects unauthorized or linked-category writes', async () => {
    expect((await POST(request(input, 'https://other.example'))).status).toBe(403);
    expect(getAuthenticatedUser).not.toHaveBeenCalled();
    vi.mocked(getAuthenticatedUser).mockResolvedValue(null);
    expect((await POST(request(input))).status).toBe(401);
    const { database, collection } = fakeMongo();
    vi.mocked(getAuthenticatedUser).mockResolvedValue({
      user: { ...actor, role: 'service_technician', username: 'tech', active: true, sessionVersion: 0 }, database
    });
    expect((await POST(request(input))).status).toBe(403);
    vi.mocked(getAuthenticatedUser).mockResolvedValue({
      user: { ...actor, username: 'owner', active: true, sessionVersion: 0 }, database
    });
    const invalid = await POST(request({ ...input, categoryId: 'salary' }));
    expect(invalid.status).toBe(400);
    expect(invalid.headers.get('cache-control')).toBe('private, no-store');
    expect(collection).toHaveBeenCalledWith(EXPENSE_CATEGORY_COLLECTION);
  });
});
