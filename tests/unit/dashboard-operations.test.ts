import { describe, expect, it, vi } from 'vitest';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { OverviewDashboard } from '@/app/dashboard/overview/overview-dashboard';
import { Decimal128, MongoClient, type Db } from 'mongodb';
import { GET } from '@/app/api/dashboard/overview/route';
import { farmQuantity, serviceDashboardFilter, serviceDashboardStatus } from '@/modules/dashboard/operation-filters';

const state = vi.hoisted(() => ({ database: undefined as Db | undefined }));
vi.mock('@/lib/auth/current-user', () => ({
  getAuthenticatedUser: async () => ({ database: state.database, user: { id: 'test-owner', name: 'Test owner', role: 'owner' } })
}));

describe('dashboard operational counts and filters', () => {
  it('uses numerical quantity aggregation and distinct service filters without including closed jobs', () => {
    const now = new Date('2026-12-11T12:00:00Z');
    expect(farmQuantity('producedQuantity').$sum.$convert).toMatchObject({ input: '$producedQuantity', to: 'decimal' });
    expect(farmQuantity('quantity').$sum.$convert.input).toBe('$quantity');
    expect(serviceDashboardFilter('open', now)).toEqual({ status: { $nin: ['completed', 'cancelled'] } });
    expect(serviceDashboardFilter('overdue', now)).toMatchObject({ scheduledAt: { $lt: now } });
    expect(serviceDashboardFilter('upcoming', now)).toMatchObject({ scheduledAt: { $gte: now, $lte: new Date('2026-12-18T12:00:00Z') } });
    expect(serviceDashboardStatus(['open', 'overdue'])).toBeUndefined();
  });

  it.skipIf(!process.env.BW_DASHBOARD_TEST_MONGO_PORT)('matches dashboard API totals and the filtered rows using isolated MongoDB fixtures', async () => {
    const port = Number(process.env.BW_DASHBOARD_TEST_MONGO_PORT);
    if (!Number.isInteger(port) || port < 1024 || port > 65535) throw new Error('A local test database port is required.');
    const client = new MongoClient('mongodb://127.0.0.1:' + port, { serverSelectionTimeoutMS: 3_000 });
    const database = client.db('dashboard_qa_' + crypto.randomUUID().replaceAll('-', ''));
    state.database = database;
    try {
      const date = new Date('2026-12-11T12:00:00Z');
      const now = new Date();
      await database.collection('divisions').insertMany([{ id: 'fish-farm', name: 'Fish farm', active: true }, { id: 'aquarium-service', name: 'Aquarium service', active: true }]);
      await database.collection('farm_tanks').insertOne({ divisionId: 'fish-farm', status: 'active', currentFishCount: 9 });
      await database.collection('fish_batches').insertOne({ divisionId: 'fish-farm', occurredAt: date, producedQuantity: '12', remainingQuantity: '9' });
      await database.collection('farm_events').insertMany([{ divisionId: 'fish-farm', occurredAt: date, type: 'production', quantity: '12' }, { divisionId: 'fish-farm', occurredAt: date, type: 'mortality', quantity: '3' }]);
      const daysFromNow = (days: number) => new Date(now.getTime() + days * 86_400_000);
      await database.collection('service_jobs').insertMany([
        { id: 'later', divisionId: 'aquarium-service', status: 'scheduled', scheduledAt: daysFromNow(8) },
        { id: 'due', divisionId: 'aquarium-service', status: 'scheduled', scheduledAt: daysFromNow(1) },
        { id: 'late', divisionId: 'aquarium-service', status: 'scheduled', scheduledAt: daysFromNow(-1) },
        { id: 'unscheduled', divisionId: 'aquarium-service', status: 'pending' },
        { id: 'completed', divisionId: 'aquarium-service', status: 'completed', scheduledAt: daysFromNow(-1) }
      ]);
      const d = Decimal128.fromString;
      await database.collection('sales').insertMany([
        { id: 'service-invoice', serviceJobId: 'completed', divisionId: 'aquarium-service', locationId: 'aquarium-service', occurredAt: date, totalAmount: d('1200'), paidAmount: d('300'), dueAmount: d('900') },
        { id: 'out-of-period', serviceJobId: 'earlier', divisionId: 'aquarium-service', locationId: 'aquarium-service', occurredAt: new Date('2026-12-10T12:00:00Z'), totalAmount: d('9999') }
      ]);
      await database.collection('payment_allocations').insertMany([
        { saleId: 'service-invoice', amount: d('400') },
        { saleId: 'service-invoice', sourceType: 'sale-return-credit', amount: d('100') }
      ]);
      await database.collection('sale_returns').insertOne({ saleId: 'service-invoice', refundMethod: 'customer_credit', refundAmount: d('100') });
      const response = await GET(new Request('http://localhost/api/dashboard/overview?from=2026-12-11&to=2026-12-11'));
      expect(response.status).toBe(200);
      const summary = await response.json();
      expect(summary.financial.serviceFinance).toEqual({ netInvoiced: '1100.00', netPayments: '700.00', outstanding: '400.00', count: 1 });
      expect(summary.financial.salesAmount).toBe('1200.00');
      expect(summary.operations.farm).toEqual({ activeTanks: 1, liveFish: 9, batches: 1, produced: '12', mortalities: 1, mortalityQuantity: '3' });
      expect(summary.operations.service).toEqual({ openJobs: 4, overdueJobs: 1, upcomingJobs: 1 });
      const html = renderToStaticMarkup(createElement(OverviewDashboard, { initialSummary: summary, userId: 'test-owner', role: 'owner' }));
      expect(html).toContain('Aquarium Service income');
      expect(html).toContain('12 fish produced');
      expect(html).toContain('3 fish recorded');
      for (const link of ['status=open', 'status=overdue', 'status=upcoming', 'activity=production#fish-batches', 'activity=mortality#farm-events']) {
        expect(html).toContain(link + '"');
      }
      for (const [status, ids] of [['open', ['due', 'late', 'later', 'unscheduled']], ['overdue', ['late']], ['upcoming', ['due']]] as const) {
        const results = await database.collection('service_jobs').find({ divisionId: 'aquarium-service', ...serviceDashboardFilter(status, now) }).toArray();
        expect(results.map(row => row.id).sort()).toEqual(ids);
      }
    } finally {
      state.database = undefined;
      await database.dropDatabase();
      await client.close();
    }
  }, 15_000);
});
