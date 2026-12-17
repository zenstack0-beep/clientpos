import { randomUUID } from 'node:crypto';
import { Decimal128, MongoClient } from 'mongodb';
import { expect, it, vi } from 'vitest';
import { POST } from '@/app/api/payments/customer/route';
import { readCustomerStatement } from '@/modules/accounting/statement-reader';

const getAuthenticatedUser = vi.hoisted(() => vi.fn());
vi.mock('@/lib/auth/current-user', () => ({ getAuthenticatedUser }));
const request = (draft: object) => POST(new Request('https://test.example/api/payments/customer', {
  method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(draft)
}));

it('keeps the existing authentication and customer-payment roles', async () => {
  getAuthenticatedUser.mockResolvedValueOnce(null);
  expect((await request({})).status).toBe(401);
  getAuthenticatedUser.mockResolvedValueOnce({ user: { id: randomUUID(), role: 'farm_operator' } });
  expect((await request({})).status).toBe(403);
});

const port = Number(process.env.BW_FARM_RECEIVABLE_MONGO_PORT || 0);
it.runIf(Number.isInteger(port) && port > 0 && port < 65536)('receives and reports partial Farm credit payments exactly once without settling Shop or Service', async () => {
  const client = await MongoClient.connect('mongodb://127.0.0.1:' + port + '/?directConnection=true', { serverSelectionTimeoutMS: 5000 });
  const db = client.db('bw_farm_receivables_' + randomUUID().replaceAll('-', ''));
  const d = Decimal128.fromString;
  const customerId = randomUUID(), otherCustomer = randomUUID(), farmId = randomUUID(), newerFarmId = randomUUID();
  const legacyId = randomUUID(), shopId = randomUUID(), serviceId = randomUUID();
  const [farm, shop, service] = ['fish-farm', 'aquarium-shop', 'aquarium-service'];
  const date = (day: number) => new Date(Date.UTC(2026, 5, day));
  const owner = { id: randomUUID(), role: 'owner' };
  getAuthenticatedUser.mockResolvedValue({ user: owner, database: db });
  try {
    await db.collection('divisions').insertMany([farm, shop, service].map(id => ({ id, active: true })));
    await db.collection('chart_of_accounts').insertMany(['account-1010', 'account-1100', 'account-2100'].map(id => ({ id, active: true })));
    await db.collection('customers').insertOne({ id: customerId, name: 'Farm buyer', active: true });
    await db.collection('customer_balances').insertOne({ customerId, balance: d('305.03'), advance: d('0.00') });
    await db.collection('sales').insertMany([
      { id: shopId, divisionId: shop, occurredAt: date(1), createdAt: date(1), totalAmount: d('60.00'), dueAmount: d('60.00'), customerId },
      { id: serviceId, divisionId: service, occurredAt: date(2), createdAt: date(2), totalAmount: d('30.00'), dueAmount: d('30.00'), customerId },
      { id: legacyId, divisionId: farm, occurredAt: date(4), createdAt: date(4), totalAmount: d('25.01'), dueAmount: d('25.01'), customerId }
    ]);
    const direct = (id: string, total: string, day: number, buyerId = customerId, paymentMethod = 'credit') =>
      ({ _id: id, id, divisionId: farm, occurredAt: date(day), total: d(total),
        dueAmount: d(paymentMethod === 'credit' ? total : '0.00'), customerId: buyerId, paymentMethod });
    await db.collection<ReturnType<typeof direct>>('farm_sales').insertMany([
      direct(newerFarmId, '90.00', 5), direct(farmId, '100.02', 3),
      direct(randomUUID(), '500.00', 1, otherCustomer),
      direct(randomUUID(), '42.00', 2, customerId, 'cash')
    ]);
    const before = await readCustomerStatement(db, customerId);
    expect(before.statement.openingBalance).toBe('0.00');
    expect(before.statement.closingBalance).toBe('305.03');
    expect(before.statement.rows.filter(row => row.description === 'Farm sales invoice').map(row => row.reference)).toEqual([farmId, newerFarmId]);

    const draft = { paymentId: randomUUID(), customerId, divisionId: farm, amount: '120.02', method: 'bank_transfer', occurredAt: date(7).toISOString() };
    const first = await request(draft);
    expect(first.status).toBe(201);
    expect(await first.json()).toMatchObject({ payment: { amount: '120.02', appliedAmount: '120.02', advanceAmount: '0.00', duplicate: false } });
    const retry = await request(draft);
    expect(retry.status).toBe(200);
    expect(await retry.json()).toMatchObject({ payment: { duplicate: true } });
    expect((await request({ ...draft, amount: '120.03' })).status).toBe(409);

    const followUp = await request({ ...draft, paymentId: randomUUID(), amount: '7.00', occurredAt: date(8).toISOString() });
    expect(followUp.status).toBe(201);
    const allocations = await db.collection('payment_allocations').find().sort({ _id: 1 }).toArray();
    expect(allocations.map(item => [item.saleId, item.amount.toString(), item.divisionId])).toEqual([
      [farmId, '100.02', farm], [legacyId, '20.00', farm], [legacyId, '5.01', farm], [newerFarmId, '1.99', farm]
    ]);
    const journals = await db.collection('journal_entries').find().toArray();
    expect(journals).toHaveLength(2);
    expect(journals.map(row => row.lines.map((line: { accountId: string }) => line.accountId))).toEqual([
      ['account-1010', 'account-1100'], ['account-1010', 'account-1100']
    ]);
    const after = await readCustomerStatement(db, customerId);
    expect(after).toMatchObject({ currentReceivable: '178.01', currentAdvance: '0.00',
      statement: { openingBalance: '0.00', closingBalance: '178.01' } });
    expect(after.statement.rows.filter(row => row.description.startsWith('Customer receipt'))).toHaveLength(2);
    expect(await db.collection('customer_payments').countDocuments()).toBe(2);
  } finally {
    getAuthenticatedUser.mockReset();
    await db.dropDatabase().finally(() => client.close());
  }
}, 20000);
