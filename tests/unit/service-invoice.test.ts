import { randomUUID } from 'node:crypto';
import { Decimal128, MongoClient, type Db, type ClientSession } from 'mongodb';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { canIssueServiceInvoice, issueServiceInvoice, serviceInvoiceData, serviceInvoiceSchema } from '@/modules/service/invoices';
import { createCustomerPaymentInTransaction } from '@/modules/accounting/payments';

const draft = { recorded: [], labor: [{ description: 'Tank cleaning', price: '600.00' }], notes: '' };
const owner = { id: randomUUID(), name: 'QA Owner', role: 'owner' };
it('validates service billing input and limits issuance to finance-capable service roles', () => {
  expect(serviceInvoiceSchema.safeParse(draft).success).toBe(true);
  expect(serviceInvoiceSchema.safeParse({ ...draft, labor: [{ description: 'Cleaning', price: '-1' }] }).success).toBe(false);
  expect(serviceInvoiceSchema.safeParse({ ...draft, payment: { method: 'cash', amount: '20' } }).success).toBe(false);
  expect(canIssueServiceInvoice(owner.role)).toBe(true);
  expect(canIssueServiceInvoice('service_technician')).toBe(false);
  expect(canIssueServiceInvoice('cashier')).toBe(false);
});

describe.skipIf(process.env.BW_SERVICE_INVOICE_QA !== '1')('Service invoice transaction tests on an isolated local replica', () => {
  const client = new MongoClient('mongodb://127.0.0.1:29171/?replicaSet=serviceinvoiceqa', { serverSelectionTimeoutMS: 3500 });
  const divisionId = 'aquarium-service', customerId = randomUUID(), site = randomUUID(), jobId = randomUUID(), openJob = randomUUID();
  let db: Db;
  const d = Decimal128.fromString;
  const run = <T>(callback: (session: ClientSession) => Promise<T>) =>
    client.withSession(session => session.withTransaction(() => callback(session)));
  beforeAll(async () => {
    await client.connect();
    db = client.db('blue_water_service_qa_' + randomUUID().replaceAll('-', ''));
    await db.collection('divisions').insertOne({ id: divisionId, active: true });
    await db.collection('inventory_locations').insertOne({ id: divisionId, active: true, divisionIds: [divisionId] });
    await db.collection('customers').insertOne({ id: customerId, name: 'Fixture customer', active: true, type: 'retail', creditLimit: d('2000') });
    await db.collection('chart_of_accounts').insertMany(['1010','1100','4000'].map(code => ({ id: 'account-' + code, active: true })));
    await db.collection('service_jobs').insertMany([{ id: jobId, jobNumber: 'SJ-QA', status: 'completed' }, { id: openJob, jobNumber: 'SJ-OPEN', status: 'in_progress' }].map(row => ({ ...row, divisionId, customerId, serviceLocationId: site, serviceLocationName: 'Lobby' })));
    await db.collection('service_material_issues').insertOne({ id: 'part', jobId, divisionId, status: 'posted', productName: 'Filter', unitName: 'Each', usageKind: 'replaced_part', quantity: d('2.000') });
    await db.collection<{ _id: string } & Record<string, unknown>>('service_site_fish_movements').insertMany([
      { _id: 'placed', jobId, customerId, serviceLocationId: site, action: 'placed', species: 'Sample fish', quantity: 3 },
      { _id: 'removed', jobId, customerId, serviceLocationId: site, action: 'removed', species: 'Sample fish', quantity: 1 }
    ]);
    await db.collection('fish_batches').insertOne({ id: 'batch', remainingQuantity: '8' });
    await db.collection('stock_balances').insertOne({ productId: 'part', onHand: d('6') });
  });
  afterAll(async () => { if (db) await db.dropDatabase(); await client.close(); });
  it('blocks open jobs and rejects stale/missing recorded item prices without posting', async () => {
    await expect(serviceInvoiceData(db, openJob)).rejects.toThrow('Complete and sync');
    await expect(run(s => issueServiceInvoice(db, s, owner, jobId, draft))).rejects.toThrow('job items have changed');
    expect(await db.collection('sales').countDocuments()).toBe(0);
  });
  it('issues exactly once, allocates later receipts, and never issues materials or fish a second time', async () => {
    const loaded = await serviceInvoiceData(db, jobId);
    expect(loaded.recorded).toEqual([
      { id: 'fish:placed', description: 'Fish: Sample fish', quantity: '3' },
      { id: 'material:part', description: 'Replacement part: Filter (Each)', quantity: '2.000' }
    ]);
    const priced = { ...draft, labor: [{ description: 'Tank cleaning', price: '650.00' }], discount: '50.00', recorded: [{ id: 'fish:placed', price: '100' }, { id: 'material:part', price: '150' }] };
    const issue = () => run(s => issueServiceInvoice(db, s, owner, jobId, priced));
    const results = await Promise.all([issue(), issue()]);
    const issued = results.find(row => !row.existing)!;
    expect(results.find(row => row.existing)).toMatchObject({ invoice: issued.invoice, existing: true });
    const sale = await db.collection('sales').findOne({ id: issued.invoice.id });
    expect(sale).toMatchObject({ serviceJobId: jobId, divisionId, totalAmount: d('1200.00'), dueAmount: d('1200.00') });
    expect(sale?.items.every((row: { trackStock: boolean }) => row.trackStock === false)).toBe(true);
    expect(await db.collection('sales').countDocuments()).toBe(1);
    expect(await db.collection('journal_entries').countDocuments({ transactionId: issued.invoice.id, divisionId })).toBe(1);
    expect(await db.collection('inventory_movements').countDocuments()).toBe(0);
    expect((await db.collection('stock_balances').findOne())?.onHand).toEqual(d('6'));
    expect((await db.collection('fish_batches').findOne())?.remainingQuantity).toBe('8');
    const receipt = await run(s => createCustomerPaymentInTransaction(db, s, owner, { customerId, divisionId, paymentId: randomUUID(), amount: '400.00', method: 'bank_transfer', originMode: 'online', notes: '' }));
    expect(receipt.appliedAmount).toBe('400.00');
    expect((await db.collection('customer_balances').findOne({ customerId }))?.balance).toEqual(d('800.00'));
  }, 10_000);
});
