import { MongoServerError, type Db } from 'mongodb';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { POST } from '@/app/api/service/fuel/route';
import { getAuthenticatedUser } from '@/lib/auth/current-user';
import { serviceFuelDraftSchema, serviceFuelFiltersSchema } from '@/lib/validation/service-fuel';
import { readServiceFuelExpenses, recordServiceFuelExpense, SERVICE_FUEL_COLLECTION } from '@/modules/service/fuel-expenses';

vi.mock('@/lib/auth/current-user', () => ({ getAuthenticatedUser: vi.fn() }));

const actor = { id: 'owner-1', name: 'Preview Owner', role: 'owner' };
const now = new Date('2026-12-08T20:00:00Z');
const input = {
  eventId: '059fbf16-0a65-49fd-b6f0-28769911f0d1', refuelDate: '2026-12-09', vehicle: '  ab-1234  ',
  amount: '5420.5', litres: '15.125', reference: 'Test receipt', notes: 'Service van'
};
const draft = serviceFuelDraftSchema.parse(input);
const url = 'https://example.test/api/service/fuel';

function memoryDatabase() {
  const rows = new Map<string, Record<string, unknown>>();
  const insertOne = vi.fn(async (row: Record<string, unknown> & { _id: string }) => {
    if (rows.has(row._id)) throw new MongoServerError({ code: 11000 });
    rows.set(row._id, row);
    return { insertedId: row._id };
  });
  const findOne = vi.fn(async (query: { _id: string; divisionId: string }) => {
    const row = rows.get(query._id);
    return row?.divisionId === query.divisionId ? row : null;
  });
  const aggregate = vi.fn(() => ({ toArray: async () => [] }));
  const collection = vi.fn(() => ({ insertOne, findOne, aggregate }));
  const database = { collection } as unknown as Db;
  return { database, collection, insertOne, aggregate, rows };
}

function request(body: unknown, origin = 'https://example.test') {
  return new Request(url, { method: 'POST', headers: { origin, 'content-type': 'application/json' }, body: JSON.stringify(body) });
}

beforeEach(() => vi.resetAllMocks());

describe('service fuel validation and recording', () => {
  it('accepts positive decimal amounts and actual dates only', () => {
    expect(draft.vehicle).toBe('AB-1234');
    expect(serviceFuelDraftSchema.safeParse({ ...input, amount: '1.005' }).success).toBe(false);
    expect(serviceFuelDraftSchema.safeParse({ ...input, amount: '0.00' }).success).toBe(false);
    expect(serviceFuelDraftSchema.safeParse({ ...input, amount: '1e4' }).success).toBe(false);
    expect(serviceFuelDraftSchema.safeParse({ ...input, litres: '0.1234' }).success).toBe(false);
    expect(serviceFuelDraftSchema.safeParse({ ...input, refuelDate: '2026-02-30' }).success).toBe(false);
    expect(serviceFuelDraftSchema.safeParse({ ...input, divisionId: 'fish-farm' }).success).toBe(false);
    expect(serviceFuelFiltersSchema.safeParse({ from: '2026-12-09', to: '2026-12-08' }).success).toBe(false);
  });

  it('stores an expense and its audit together without posting elsewhere', async () => {
    const { database, rows, collection } = memoryDatabase();
    const saved = await recordServiceFuelExpense(database, actor, draft, now);
    expect(saved).toEqual({ expense: {
      id: input.eventId, vehicle: 'AB-1234', refuelDate: input.refuelDate, amount: '5420.50', litres: input.litres,
      reference: input.reference, notes: input.notes, recordedBy: actor.name
    }, duplicate: false });
    expect(rows.get(input.eventId)).toEqual(expect.objectContaining({ divisionId: 'aquarium-service', createdByUserId: actor.id, createdAt: now }));
    expect(String(rows.get(input.eventId)?.amount)).toBe('5420.50');
    expect(collection.mock.calls).toEqual([[SERVICE_FUEL_COLLECTION]]);
  });

  it('makes the same retry safe, but rejects a changed value or actor', async () => {
    const { database, rows } = memoryDatabase();
    await recordServiceFuelExpense(database, actor, draft, now);
    expect((await recordServiceFuelExpense(database, actor, { ...draft, amount: '5420.50' }, now)).duplicate).toBe(true);
    await expect(recordServiceFuelExpense(database, actor, { ...draft, amount: '6000' }, now)).rejects.toThrow('SERVICE_FUEL_DUPLICATE_CONFLICT');
    await expect(recordServiceFuelExpense(database, { ...actor, id: 'owner-2' }, draft, now)).rejects.toThrow('SERVICE_FUEL_DUPLICATE_CONFLICT');
    expect(rows.size).toBe(1);
  });

  it('blocks unauthorized access and dates beyond today in Colombo', async () => {
    const { database, collection } = memoryDatabase();
    await expect(readServiceFuelExpenses(database, 'service_technician', { from: '', to: '', vehicle: '' }, undefined)).rejects.toThrow('SERVICE_FUEL_FORBIDDEN');
    await expect(recordServiceFuelExpense(database, { ...actor, role: 'farm_operator' }, draft, now)).rejects.toThrow('SERVICE_FUEL_FORBIDDEN');
    await expect(recordServiceFuelExpense(database, actor, { ...draft, refuelDate: '2026-12-10' }, now)).rejects.toThrow('SERVICE_FUEL_FUTURE_DATE');
    expect(collection).not.toHaveBeenCalled();
  });

  it('limits the entire report total to the Service division and applied filters', async () => {
    const { database, aggregate } = memoryDatabase();
    const result = await readServiceFuelExpenses(database, actor.role, { from: '2026-12-01', to: '2026-12-31', vehicle: 'AB-1234' }, '1');
    expect(result.total).toBe('0.00');
    expect(result.rows).toEqual([]);
    expect(aggregate).toHaveBeenCalledWith([
      { $match: { divisionId: 'aquarium-service', vehicle: 'AB-1234', refuelDate: { $gte: '2026-12-01', $lte: '2026-12-31' } } },
      { $group: { _id: null, count: { $sum: 1 }, activeCount: { $sum: { $cond: [{ $ifNull: ['$voided', false] }, 0, 1] } }, total: { $sum: { $cond: [{ $ifNull: ['$voided', false] }, 0, '$amount'] } } } }
    ]);
  });

  it('rejects cross-origin and unauthorized API writes without touching the database', async () => {
    expect((await POST(request(input, 'https://other.example.test'))).status).toBe(403);
    expect(getAuthenticatedUser).not.toHaveBeenCalled();
    vi.mocked(getAuthenticatedUser).mockResolvedValue(null);
    expect((await POST(request(input))).status).toBe(401);
    const { database, collection } = memoryDatabase();
    vi.mocked(getAuthenticatedUser).mockResolvedValue({
      user: { ...actor, role: 'service_technician', username: 'tech', active: true, sessionVersion: 0 }, database
    });
    expect((await POST(request(input))).status).toBe(403);
    expect(collection).not.toHaveBeenCalled();
  });
});
