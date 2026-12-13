import { Decimal128, type Db } from 'mongodb';
import { describe, expect, it, vi } from 'vitest';
import { bookedDateFilter, readLinkedExpenseSources } from '@/modules/expenses/linked-sources';

const fixtures: Record<string,string> = { purchases: '80.10', staff_salary_records: '181.40', service_fuel_expenses: '40.50', inventory_transfers: '60.00' };
function fixture() {
  const calls: Record<string,unknown[]> = {};
  const mock = { collection: vi.fn((name: string) => ({ aggregate: (pipeline: unknown[]) => {
    calls[name] = pipeline;
    return { next: async () => ({ amount: Decimal128.fromString(fixtures[name]), count: 1 }) };
  } })) };
  return { db: mock as unknown as Db, calls };
}
const filters = { from: '2026-12-01', to: '2026-12-03' };

describe('linked expense sources', () => {
  it('uses inclusive Colombo dates with no UTC off-by-one', () => {
    expect(bookedDateFilter(filters)).toEqual({ $gte: new Date('2026-11-30T18:30:00Z'), $lt: new Date('2026-12-03T18:30:00Z') });
    expect(() => bookedDateFilter({ from: '2026-02-30' })).toThrow('Invalid expense date');
  });
  it('separates external purchases, salary and fuel from non-cash stock transfers', async () => {
    const { db, calls } = fixture();
    const sources = await readLinkedExpenseSources(db, 'aquarium-service', filters, 'owner');
    expect(sources.map(s => [s.key, s.amount, s.excludedFromSubtotal])).toEqual([
      ['purchases', '80.10', true], ['salary', '181.40', true], ['diesel', '40.50', true], ['stock-from-shop', '60.00', true]
    ]);
    expect(calls.purchases[0]).toMatchObject({ $match: { divisionId: 'aquarium-service', status: { $ne: 'void' }, void: { $ne: true } } });
    expect(calls.staff_salary_records[0]).toMatchObject({ $match: { divisionId: 'aquarium-service', salaryDate: { $gte: filters.from, $lte: filters.to } } });
    const salary = JSON.stringify(calls.staff_salary_records[1]);
    expect(salary).toContain('$amount'); expect(salary).toContain('$employerEpf'); expect(salary).toContain('$employerEtf'); expect(salary).not.toContain('$employeeEpf');
    expect(calls.inventory_transfers[0]).toMatchObject({ $match: { sourceLocationId: 'aquarium-shop', destinationDivisionId: 'aquarium-service', status: 'completed' } });
  });
  it('does not read service fuel or transfers for Farm or Shop', async () => {
    const { db, calls } = fixture();
    await readLinkedExpenseSources(db, 'fish-farm', {});
    expect(Object.keys(calls)).toEqual(['purchases','staff_salary_records']);
    expect(calls.purchases[0]).toMatchObject({ $match: { divisionId: 'fish-farm' } });
  });
  it('does not hand an accountant links to tools they cannot access', async () => {
    const { db } = fixture();
    const sources = await readLinkedExpenseSources(db, 'aquarium-service', filters, 'accountant');
    expect(sources.filter(s => ['stock-from-shop','diesel'].includes(s.key)).every(s => !s.href)).toBe(true);
  });
});
