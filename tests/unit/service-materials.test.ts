import Decimal from 'decimal.js';
import { Decimal128, type ClientSession, type Db } from 'mongodb';
import { describe, expect, it } from 'vitest';
import { serviceMaterialIssueSchema } from '@/lib/validation/service-materials';
import { issueServiceMaterialInTransaction } from '@/modules/service/materials';

type State = Record<string, Array<Record<string, unknown>>>;
const jobId = '847ea302-4614-40a7-a15b-52a2e690f101';
const productId = '847ea302-4614-40a7-a15b-52a2e690f102';
const issueId = '847ea302-4614-40a7-a15b-52a2e690f103';
const techId = '847ea302-4614-40a7-a15b-52a2e690f104';
const owner = { id: '847ea302-4614-40a7-a15b-52a2e690f105', name: 'Blue Water Owner', role: 'owner' };

function matches(row: Record<string, unknown>, filter: Record<string, unknown>) {
  return Object.entries(filter).every(([key, expected]) => {
    const actual = row[key];
    if (expected && typeof expected === 'object') {
      const operators = expected as Record<string, unknown>;
      if ('$in' in operators) return (operators.$in as unknown[]).includes(actual);
      if ('$nin' in operators) return !(operators.$nin as unknown[]).includes(actual);
    }
    if (Array.isArray(actual)) return actual.includes(expected);
    return actual === expected;
  });
}

function fakeDatabase(state: State) {
  return {
    collection(name: string) {
      const rows = state[name] ||= [];
      return {
        async findOne(filter: Record<string, unknown>) { return rows.find(row => matches(row, filter)) || null; },
        find(filter: Record<string, unknown>) { return { async toArray() { return rows.filter(row => matches(row, filter)); } }; },
        async insertOne(row: Record<string, unknown>) {
          if (rows.some(candidate => candidate.id === row.id)) throw Object.assign(new Error('duplicate key'), { code: 11000 });
          rows.push(row); return { insertedId: row.id };
        },
        async replaceOne(filter: Record<string, unknown>, row: Record<string, unknown>) {
          const index = rows.findIndex(candidate => matches(candidate, filter));
          if (index < 0) return { matchedCount: 0 };
          rows[index] = row; return { matchedCount: 1 };
        },
        async updateOne(filter: Record<string, unknown>, update: { $set?: Record<string, unknown>; $inc?: Record<string, unknown> }) {
          const row = rows.find(candidate => matches(candidate, filter));
          if (!row) return { matchedCount: 0 };
          Object.assign(row, update.$set || {});
          for (const [key, increment] of Object.entries(update.$inc || {})) {
            const current = row[key];
            if (increment instanceof Decimal128) row[key] = Decimal128.fromString(new Decimal(current ? String(current) : '0').plus(increment.toString()).toFixed(2));
            else row[key] = Number(current || 0) + Number(increment);
          }
          return { matchedCount: 1 };
        }
      };
    }
  } as unknown as Db;
}

function baseState(): State {
  return {
    divisions: [{ id: 'aquarium-service', active: true }],
    inventory_locations: [{ id: 'aquarium-service', name: 'Aquarium Service', active: true, divisionIds: ['aquarium-service'] }],
    service_jobs: [{ id: jobId, jobNumber: 'SJ-847EA302461440A1', divisionId: 'aquarium-service', status: 'in_progress', revision: 1, assignedTechnicianId: techId, materialCostTotal: Decimal128.fromString('0.00') }],
    products: [{ id: productId, name: 'Water treatment', sku: 'WTR-1', unitId: 'litre', trackStock: true, active: true }],
    catalog_config: [{ _id: 'main', units: [{ id: 'litre', name: 'Litre', precision: 3 }] }],
    stock_balances: [{ _id: `${productId}|aquarium-service`, productId, locationId: 'aquarium-service', onHand: Decimal128.fromString('5.000'), reserved: Decimal128.fromString('1.000'), offlineAllocated: Decimal128.fromString('1.000'), weightedAverageCost: Decimal128.fromString('2.50000000'), stockValue: Decimal128.fromString('12.50'), revision: 2 }],
    service_material_issues: [], inventory_movements: [], service_job_events: [], journal_entries: [],
    chart_of_accounts: [{ id: 'account-5000', active: true }, { id: 'account-1200', active: true }]
  };
}

function command(quantity = '1.250', originMode: 'online' | 'offline' = 'online', id = issueId) {
  return serviceMaterialIssueSchema.parse({ issueId: id, jobId, divisionId: 'aquarium-service', productId, quantity, originMode, occurredAt: '2026-12-11T05:00:00.000Z' });
}

describe('aquarium service material issues', () => {
  it('issues service stock at weighted-average cost and posts one job cost and journal entry', async () => {
    const state = baseState();
    const result = await issueServiceMaterialInTransaction(fakeDatabase(state), {} as ClientSession, owner, command());
    expect(result).toMatchObject({ duplicate: false, materialCostTotal: '3.13' });
    expect(result.issue).toMatchObject({ productName: 'Water treatment', unitName: 'Litre', status: 'posted' });
    expect(result.issue.totalCost.toString()).toBe('3.13');
    expect(state.stock_balances[0].onHand?.toString()).toBe('3.750');
    expect(state.stock_balances[0].reserved?.toString()).toBe('1.000');
    expect(state.inventory_movements).toHaveLength(1);
    expect(state.inventory_movements[0]).toMatchObject({ kind: 'consumption', sourceType: 'service-material', sourceId: issueId, jobId });
    expect((state.inventory_movements[0].quantityDelta as Decimal128).toString()).toBe('-1.250');
    expect(state.service_jobs[0].materialCostTotal?.toString()).toBe('3.13');
    expect(state.service_job_events).toHaveLength(1);
    expect(state.journal_entries).toHaveLength(1);
    const lines = state.journal_entries[0].lines as Array<{ accountId: string; debit: Decimal128; credit: Decimal128 }>;
    expect(lines.map(line => [line.accountId, line.debit.toString(), line.credit.toString()])).toEqual([
      ['account-5000', '3.13', '0.00'], ['account-1200', '0.00', '3.13']
    ]);
  });

  it('is idempotent across online-to-offline retry without duplicating movement or expense', async () => {
    const state = baseState(), database = fakeDatabase(state);
    const first = await issueServiceMaterialInTransaction(database, {} as ClientSession, owner, command());
    const retry = await issueServiceMaterialInTransaction(database, {} as ClientSession, owner, command('1.250', 'offline'));
    expect(first.duplicate).toBe(false);
    expect(retry.duplicate).toBe(true);
    expect(state.service_material_issues).toHaveLength(1);
    expect(state.inventory_movements).toHaveLength(1);
    expect(state.service_job_events).toHaveLength(1);
    expect(state.journal_entries).toHaveLength(1);
  });

  it.each([
    ['replaced_part', 'Replaced part'],
    ['feed', 'Feed'],
    ['other', 'Other material']
  ] as const)('records %s in the issue and job audit without changing quantity or cost', async (usageKind, label) => {
    const state = baseState(), database = fakeDatabase(state);
    const parsed = serviceMaterialIssueSchema.parse({ ...command('1.250', 'offline'), usageKind });
    const result = await issueServiceMaterialInTransaction(database, {} as ClientSession, owner, parsed);
    expect(result.issue.usageKind).toBe(usageKind);
    expect(result.issue.totalCost.toString()).toBe('3.13');
    expect(state.stock_balances[0].onHand?.toString()).toBe('3.750');
    expect(state.service_job_events[0]).toMatchObject({ usageKind, summary: `1.250 Litre of Water treatment issued · ${label}` });
    expect(state.journal_entries).toHaveLength(1);
    await expect(issueServiceMaterialInTransaction(database, {} as ClientSession, owner, { ...parsed, originMode: 'online' })).resolves.toMatchObject({ duplicate: true });
    await expect(issueServiceMaterialInTransaction(database, {} as ClientSession, owner, command('1.250', 'offline'))).rejects.toThrow('SERVICE_MATERIAL_ID_CONFLICT');
    expect(state.inventory_movements).toHaveLength(1);
    expect(state.service_job_events).toHaveLength(1);
    expect(state.journal_entries).toHaveLength(1);
  });

  it('rejects quantities above precision or stock after reservations and offline allocations', async () => {
    const state = baseState(), database = fakeDatabase(state);
    expect(serviceMaterialIssueSchema.safeParse({ ...command(), quantity: '1.2501' }).success).toBe(false);
    await expect(issueServiceMaterialInTransaction(database, {} as ClientSession, owner, command('3.001'))).rejects.toThrow('INSUFFICIENT_STOCK');
    expect(state.stock_balances[0].onHand?.toString()).toBe('5.000');
    expect(state.service_material_issues).toHaveLength(0);
  });

  it('limits technicians to assigned non-terminal jobs and prevents ID reuse', async () => {
    const state = baseState(), database = fakeDatabase(state);
    const tech = { id: techId, name: 'Maya Tech', role: 'service_technician' };
    await issueServiceMaterialInTransaction(database, {} as ClientSession, tech, command());
    await expect(issueServiceMaterialInTransaction(database, {} as ClientSession, owner, command('0.500'))).rejects.toThrow('SERVICE_MATERIAL_ID_CONFLICT');
    state.service_jobs[0].status = 'completed';
    await expect(issueServiceMaterialInTransaction(database, {} as ClientSession, owner, command('1.000', 'online', '847ea302-4614-40a7-a15b-52a2e690f106'))).rejects.toThrow('SERVICE_JOB_TERMINAL');
  });

  it('validates bounded IDs, quantity text, and the service division', () => {
    expect(serviceMaterialIssueSchema.safeParse({ ...command(), quantity: '0' }).success).toBe(false);
    expect(serviceMaterialIssueSchema.safeParse({ ...command(), quantity: '1e6' }).success).toBe(false);
    expect(serviceMaterialIssueSchema.safeParse({ ...command(), divisionId: 'aquarium-shop' }).success).toBe(false);
    expect(serviceMaterialIssueSchema.safeParse({ ...command(), usageKind: 'arbitrary label' }).success).toBe(false);
  });
});
