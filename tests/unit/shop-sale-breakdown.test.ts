import { Decimal128, MongoClient } from 'mongodb';
import { describe, expect, it } from 'vitest';
import { loadOverviewSummary } from '@/modules/dashboard/overview';
import { shopSalesBreakdown } from '@/modules/shop/sale-classification';
import { salesHistorySelection, typedSalesHistoryPipeline, typedSalesHistoryRows, typedSalesHistoryTotals } from '@/modules/shop/sales-history';

const owner = { id: 'owner', name: 'QA owner', role: 'owner' };
const d = Decimal128.fromString;

describe('Shop sales by price type', () => {
  it('calculates exact averages without leaking a period or fabricating a missing group', () => {
    expect(shopSalesBreakdown([{ _id: 'wholesale', amount: d('1.01'), count: 2 }])).toEqual({
      wholesale: { amount: '1.01', count: 2, average: '0.51' },
      retail: { amount: '0.00', count: 0, average: '0.00' },
      unclassified: { amount: '0.00', count: 0, average: '0.00' }
    });
  });

  it('applies the date, Shop scope and posted-only rules to card drill-downs', () => {
    const selection = salesHistorySelection(owner, 'aquarium-shop', { from: '2026-12-16', to: '2026-12-16', saleType: 'wholesale', locationId: 'shop-front' })!;
    expect(selection.params.saleType).toBe('wholesale');
    expect(selection.filter).toMatchObject({
      divisionId: { $in: ['aquarium-shop'] }, locationId: 'shop-front',
      status: { $ne: 'void' }, void: { $ne: true },
      occurredAt: { $gte: new Date('2026-12-15T18:30:00Z'), $lt: new Date('2026-12-16T18:30:00Z') }
    });
    expect(salesHistorySelection(owner, 'aquarium-service', { saleType: 'wholesale' })?.params.saleType).toBeUndefined();
    expect(salesHistorySelection(owner, 'aquarium-shop', { saleType: 'bad' })?.filter).not.toHaveProperty('status');
    expect(salesHistorySelection({ ...owner, role: 'cashier' }, 'aquarium-shop', { saleType: 'wholesale' })?.filter).toHaveProperty('createdByUserId', owner.id);
    expect(salesHistorySelection({ ...owner, role: 'farm_operator' }, 'aquarium-shop', { saleType: 'wholesale' })).toBeNull();
  });

  it.skipIf(!process.env.BW_DASHBOARD_TEST_MONGO_PORT)('reconciles card totals and bill rows on a disposable MongoDB with legacy, void, different dates and divisions', async () => {
    const port = Number(process.env.BW_DASHBOARD_TEST_MONGO_PORT);
    if (!Number.isInteger(port) || port < 1024 || port > 65535) throw new Error('A loopback test port is required.');
    const client = new MongoClient('mongodb://127.0.0.1:' + port, { serverSelectionTimeoutMS: 3000 });
    const db = client.db('shop_types_qa_' + crypto.randomUUID().replaceAll('-', ''));
    try {
      await db.collection('divisions').insertOne({ id: 'aquarium-shop', name: 'Shop', active: true });
      await db.collection('inventory_locations').insertOne({ id: 'shop-front', name: 'Shop front', active: true, divisionIds: ['aquarium-shop'] });
      await db.collection('customers').insertMany([{ id: 'was-w', type: 'retail' }, { id: 'is-w', type: 'wholesale' }]);
      const base = { divisionId: 'aquarium-shop', locationId: 'shop-front', createdByUserId: owner.id, occurredAt: new Date('2026-12-16T08:00:00Z') };
      await db.collection('sales').insertMany([
        { ...base, id: 'saved-wholesale', saleType: 'wholesale', customerId: 'was-w', totalAmount: d('8.01') },
        { ...base, id: 'legacy-wholesale', customerId: 'is-w', totalAmount: d('5.00') },
        { ...base, id: 'walk-in', totalAmount: d('4.00') },
        { ...base, id: 'legacy-missing', customerId: 'missing', totalAmount: d('2.00') },
        { ...base, id: 'void', saleType: 'wholesale', status: 'void', totalAmount: d('50.00') },
        { ...base, id: 'out-of-range', saleType: 'wholesale', occurredAt: new Date('2026-12-16T18:30:00Z'), totalAmount: d('50.00') },
        { ...base, id: 'other-shop-location', saleType: 'wholesale', locationId: 'other', totalAmount: d('50.00') },
        { ...base, id: 'service', divisionId: 'aquarium-service', totalAmount: d('50.00') }
      ]);
      const dates = { from: '2026-12-16', to: '2026-12-16', locationId: 'shop-front' };
      const summary = await loadOverviewSummary(db, owner, { ...dates, divisionId: 'aquarium-shop' });
      expect(summary.financial?.salesAmount).toBe('19.01');
      expect(summary.financial?.shopSalesByType).toEqual({
        wholesale: { amount: '13.01', count: 2, average: '6.51' },
        retail: { amount: '4.00', count: 1, average: '4.00' },
        unclassified: { amount: '2.00', count: 1, average: '2.00' }
      });
      const selection = salesHistorySelection(owner, 'aquarium-shop', { ...dates, saleType: 'wholesale' })!;
      const pipeline = typedSalesHistoryPipeline(selection.filter, 'wholesale');
      const bills = await typedSalesHistoryRows(db, pipeline, 0, 20);
      expect(bills.map(bill => bill.id).sort()).toEqual(['legacy-wholesale', 'saved-wholesale']);
      const totals = await typedSalesHistoryTotals(db, pipeline);
      expect(totals?.total.toString()).toBe('13.01');
      expect(totals?.count).toBe(2);
    } finally { await db.dropDatabase(); await client.close(); }
  });
});
