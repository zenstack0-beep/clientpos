import { Decimal128, MongoClient } from 'mongodb';
import { expect, it } from 'vitest';
import { createCustomerPaymentInTransaction } from '@/modules/accounting/payments';
import { readCustomerStatement } from '@/modules/accounting/statement-reader';
import { readDivisionPerformance } from '@/modules/dashboard/division-performance';
import { recordFarmSale } from '@/modules/farm/sales';
import { readFarmCreditSummary, readFarmOutstandingBySale } from '@/modules/farm/receivables';

it.skipIf(!process.env.BW_DASHBOARD_TEST_MONGO_PORT)('reports period credit sales, all-date Farm debt and per-bill balances after partial payments', async () => {
  const port = Number(process.env.BW_DASHBOARD_TEST_MONGO_PORT);
  if (!Number.isInteger(port) || port < 1024 || port > 65535) throw new Error('A loopback test port is required.');
  const client = new MongoClient('mongodb://127.0.0.1:' + port, { serverSelectionTimeoutMS: 3000 });
  await client.connect();
  const db = client.db('farm_credit_dashboard_qa_' + crypto.randomUUID().replaceAll('-', ''));
  const d = Decimal128.fromString;
  const start = new Date('2026-12-16T18:30:00Z'), endExclusive = new Date('2026-12-17T18:30:00Z');
  const current = { divisionId: 'fish-farm', customerId: 'qa-customer', paymentMethod: 'credit', occurredAt: start };
  try {
    await db.collection<{ _id: string } & Record<string, unknown>>('farm_sales').insertMany([
      { ...current, _id: 'partial', total: d('1000.00'), dueAmount: d('1000.00') },
      { ...current, _id: 'settled', total: d('900.00'), dueAmount: d('900.00') },
      { ...current, _id: 'older', occurredAt: new Date(start.getTime()-1), total: d('120.55'), dueAmount: d('120.55') },
      { ...current, _id: 'cheque', paymentMethod: 'cheque', total: d('2200.00'), dueAmount: d('0.00') },
      { ...current, _id: 'not-farm', divisionId: 'aquarium-shop', total: d('9000.00'), dueAmount: d('9000.00') }
    ]);
    await db.collection('payment_allocations').insertMany([
      { saleId: 'partial', divisionId: 'fish-farm', customerId: 'qa-customer', amount: d('500.00') },
      { saleId: 'partial', divisionId: 'aquarium-shop', customerId: 'qa-customer', amount: d('300.00') },
      { saleId: 'partial', divisionId: 'fish-farm', customerId: 'somebody-else', amount: d('30.00') },
      { saleId: 'settled', divisionId: 'fish-farm', customerId: 'qa-customer', amount: d('900.00') }
    ]);
    expect(await readFarmCreditSummary(db, { start, endExclusive })).toEqual({
      periodCount: 2, periodSales: '1900.00', openCount: 2, outstanding: '620.55'
    });
    expect(await readFarmOutstandingBySale(db, ['partial','settled','cheque','not-farm']))
      .toEqual({ partial: '500.00', settled: '0.00' });
  } finally { await db.dropDatabase(); await client.close(); }
});

it.skipIf(!process.env.BW_DASHBOARD_TEST_MONGO_PORT)('reconciles Farm credit checkout, partial customer receipt, dashboard and statement without counting revenue twice', async () => {
  const port = Number(process.env.BW_DASHBOARD_TEST_MONGO_PORT);
  if (!Number.isInteger(port) || port < 1024 || port > 65535) throw new Error('A loopback test port is required.');
  const client = await MongoClient.connect('mongodb://127.0.0.1:' + port, { serverSelectionTimeoutMS: 3000 });
  const db = client.db('farm_credit_e2e_qa_' + crypto.randomUUID().replaceAll('-', ''));
  const session = client.startSession();
  const d = Decimal128.fromString, farm = 'fish-farm', uid = () => crypto.randomUUID();
  const tank = uid(), batchId = uid(), customerId = uid(), saleId = uid(), paymentId = uid();
  const now = new Date('2026-12-17T08:00:00Z'), actor = { id: uid(), role: 'owner' };
  const bounds = { start: new Date('2026-12-16T18:30:00Z'), endExclusive: new Date('2026-12-17T18:30:00Z'),
    range: { from: '2026-12-17', to: '2026-12-17' } };
  try {
    await db.collection('divisions').insertOne({ id: farm, active: true });
    await db.collection('chart_of_accounts').insertMany(['1010','1100','2100','4000'].map(code => ({ id: 'account-' + code, active: true })));
    await db.collection('customers').insertOne({ id: customerId, name: 'QA Farm buyer', active: true, creditLimit: d('2000.00') });
    await db.collection('farm_tanks').insertOne({ id: tank, divisionId: farm, status: 'active', currentFishCount: 3, name: 'QA tank' });
    await db.collection('fish_batches').insertOne({ id: batchId, divisionId: farm, tankId: tank, status: 'active', remainingQuantity: '3', species: 'QA fish', batchCode: 'QA-BATCH' });
    const draft = { saleId, customerId, paymentMethod: 'credit' as const, reference: '', lines: [{ batchId, quantity: 2, unitPrice: '500.00' }] };
    expect(await session.withTransaction(() => recordFarmSale(db, session, actor, draft, now))).toMatchObject({ total: '1000.00', dueAmount: '1000.00' });
    expect(await readFarmOutstandingBySale(db, [saleId])).toEqual({ [saleId]: '1000.00' });
    const receipt = { paymentId, customerId, divisionId: farm, amount: '500.00', method: 'bank_transfer' as const, occurredAt: now.toISOString(), originMode: 'online' as const, notes: '' };
    expect(await session.withTransaction(() => createCustomerPaymentInTransaction(db, session, actor, receipt))).toMatchObject({ appliedAmount: '500.00', advanceAmount: '0.00' });
    expect(await session.withTransaction(() => createCustomerPaymentInTransaction(db, session, actor, receipt))).toMatchObject({ duplicate: true });
    expect(await db.collection('payment_allocations').countDocuments({ saleId, paymentId })).toBe(1);
    expect(await readFarmOutstandingBySale(db, [saleId])).toEqual({ [saleId]: '500.00' });
    expect(await readFarmCreditSummary(db, bounds)).toEqual({ periodSales: '1000.00', periodCount: 1, outstanding: '500.00', openCount: 1 });
    expect((await readCustomerStatement(db, customerId)).statement).toMatchObject({ openingBalance: '0.00', closingBalance: '500.00' });
    expect((await readDivisionPerformance(db, farm, bounds)).grossSales).toBe('1000.00');
    expect((await readDivisionPerformance(db, 'aquarium-shop', bounds)).grossSales).toBe('0.00');
    expect((await db.collection('farm_tanks').findOne({ id: tank }))?.currentFishCount).toBe(1);
  } finally { await session.endSession(); await db.dropDatabase(); await client.close(); }
});
