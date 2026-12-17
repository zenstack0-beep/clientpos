import { createHash, randomUUID } from 'node:crypto';
import { Decimal128, MongoClient, type ClientSession, type Db } from 'mongodb';
import { expect, it, vi } from 'vitest';
import { recordFarmSale } from '@/modules/farm/sales';
import { farmSaleSchema } from '@/lib/validation/farm-sale';
import { POST } from '@/app/api/farm/sales/route';
import { readDivisionPerformance } from '@/modules/dashboard/division-performance';

const auth = vi.hoisted(() => vi.fn());
vi.mock('@/lib/auth/current-user', () => ({ getAuthenticatedUser: auth }));
const now = () => new Date();
const uid = randomUUID;
const example = () => ({ saleId: uid(), paymentMethod: 'cash' as const, reference: '', lines: [{ batchId: uid(), quantity: 1, unitPrice: '12.50' }] });
const request = (value: unknown) => POST(new Request('https://test.example/api/farm/sales', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(value) }));

it('restricts Farm sale details to positive whole fish, positive currency and distinct batches', () => {
  const valid = example();
  expect(farmSaleSchema.parse(valid).lines[0].unitPrice).toBe('12.50');
  for (const bad of [
    { ...valid, divisionId: 'aquarium-shop' },
    { ...valid, lines: [] },
    { ...valid, lines: [valid.lines[0], valid.lines[0]] },
    { ...valid, lines: [{ ...valid.lines[0], quantity: 1.5 }] },
    { ...valid, lines: [{ ...valid.lines[0], quantity: 0 }] },
    { ...valid, lines: [{ ...valid.lines[0], unitPrice: '0' }] },
    { ...valid, lines: [{ ...valid.lines[0], unitPrice: '1.001' }] },
    { ...valid, paymentMethod: 'credit' }
  ]) expect(farmSaleSchema.safeParse(bad).success).toBe(false);
});

it('keeps the original parsed paid-sale hash and does not touch stock on legacy replay', async () => {
  const draft = example(), actor = { id: uid(), role: 'manager' };
  const oldHash = createHash('sha256').update(JSON.stringify({
    saleId: draft.saleId, paymentMethod: 'cash', reference: '', lines: draft.lines
  })).digest('hex');
  const collection = vi.fn().mockReturnValue({ findOne: async () => ({
    _id: draft.saleId, createdBy: actor.id, payloadHash: oldHash, paymentMethod: 'cash',
    total: Decimal128.fromString('12.50'), occurredAt: now()
  }) });
  const result = await recordFarmSale({ collection } as unknown as Db, {} as ClientSession, actor, farmSaleSchema.parse(draft));
  expect(result).toMatchObject({ id: draft.saleId, paymentMethod: 'cash', total: '12.50', dueAmount: '0.00', duplicate: true });
  expect(collection.mock.calls).toEqual([['farm_sales']]);
});

it('validates Shop-independent cheque and customer-backed credit declarations', () => {
  const draft = example(), customerId = uid();
  expect(farmSaleSchema.safeParse({ ...draft, paymentMethod: 'cheque', reference: 'CHQ-01' }).success).toBe(true);
  expect(farmSaleSchema.safeParse({ ...draft, paymentMethod: 'credit', customerId }).success).toBe(true);
  expect(farmSaleSchema.safeParse({ ...draft, paymentMethod: 'credit' }).success).toBe(false);
  expect(farmSaleSchema.safeParse({ ...draft, paymentMethod: 'credit', customerId: 'invalid' }).success).toBe(false);
});

it('rejects unauthenticated and non-accounting Farm operators without touching data', async () => {
  auth.mockResolvedValueOnce(null);
  expect((await request(example())).status).toBe(401);
  auth.mockResolvedValueOnce({ user: { id: 'worker', role: 'farm_operator' } });
  expect((await request(example())).status).toBe(403);
});

const port = Number(process.env.BW_FARM_SALE_MONGO_PORT || 0);
it.runIf(Number.isInteger(port) && port > 0 && port < 65536)('posts Farm-only income, preserves exact quantities and does not double-post, even after a failed line or concurrent sale', async () => {
  const client = await MongoClient.connect('mongodb://127.0.0.1:' + port + '/?directConnection=true', { serverSelectionTimeoutMS: 5000 });
  const db = client.db('bw_farm_sale_test_' + uid().replaceAll('-', ''));
  const d = Decimal128.fromString;
  const owner = { id: uid(), role: 'owner' };
  const farm = 'fish-farm', shop = 'aquarium-shop', service = 'aquarium-service';
  const tank = uid(), shopTank = uid();
  const guppy = uid(), molly = uid(), shopFish = uid(), foreignTank = uid();
  auth.mockResolvedValue({ user: owner, database: db });
  try {
    await db.collection('chart_of_accounts').insertMany(['account-1000', 'account-1010', 'account-4000'].map(id => ({ id, active: true })));
    await db.collection('fish_batches').insertMany([
      { id: guppy, divisionId: farm, status: 'active', remainingQuantity: '3', tankId: tank, batchCode: 'F01', species: 'Guppy' },
      { id: molly, divisionId: farm, status: 'active', remainingQuantity: '2', tankId: tank, batchCode: 'F02', species: 'Molly' },
      { id: shopFish, divisionId: shop, status: 'active', remainingQuantity: '9', tankId: shopTank, batchCode: 'S01', species: 'Shop fish' },
      { id: foreignTank, divisionId: farm, status: 'active', remainingQuantity: '9', tankId: shopTank, batchCode: 'F03', species: 'Wrong tank' }
    ]);
    await db.collection('farm_tanks').insertMany([
      { id: tank, divisionId: farm, status: 'active', currentFishCount: 5, name: 'Farm tank 1' },
      { id: shopTank, divisionId: shop, status: 'active', currentFishCount: 9, name: 'Not Farm' }
    ]);
    await db.collection('cash_sessions').insertMany([farm, shop, service].map(divisionId => ({ divisionId, status: 'open', cashSales: d('4.00') })));
    await db.collection('operating_expenses').insertOne({ divisionId: farm, expenseDate: now().toISOString().slice(0, 10), amount: d('3.00'), categoryId: 'other' });
    const line = (batchId: string, quantity = 1, unitPrice = '10.25') => ({ batchId, quantity, unitPrice });
    const seed = { ...example(), lines: [line(guppy, 1), line(molly, 3)] };
    for (const bad of [seed, { ...seed, lines: [line(guppy, 1), line(shopFish)] }, { ...seed, lines: [line(foreignTank)] }]) {
      const response = await request(bad);
      expect(response.status).toBe(409);
    }
    expect(await db.collection('fish_batches').findOne({ id: guppy })).toMatchObject({ remainingQuantity: '3' });
    expect(await db.collection('farm_tanks').findOne({ id: tank })).toMatchObject({ currentFishCount: 5 });
    expect(await db.collection('farm_sales').countDocuments()).toBe(0);
    expect(await db.collection('farm_events').countDocuments()).toBe(0);

    const sale = { ...example(), reference: 'QA farm', lines: [line(guppy, 1), line(molly, 2, '6.25')] };
    const first = await request(sale);
    expect(first.status).toBe(201);
    expect(await first.json()).toMatchObject({ id: sale.saleId, total: '22.75', duplicate: false });
    const replay = await request(sale);
    expect(replay.status).toBe(200);
    expect(await replay.json()).toMatchObject({ id: sale.saleId, total: '22.75', duplicate: true });
    expect((await request({ ...sale, reference: 'changed' })).status).toBe(409);
    auth.mockResolvedValue({ user: { ...owner, id: uid() }, database: db });
    expect((await request(sale)).status).toBe(409);
    auth.mockResolvedValue({ user: owner, database: db });
    expect(await db.collection('farm_sales').countDocuments()).toBe(1);
    expect(await db.collection('farm_events').countDocuments({ type: 'sale' })).toBe(2);
    expect(await db.collection('fish_batches').findOne({ id: molly })).toMatchObject({ remainingQuantity: '0', status: 'depleted' });
    expect(await db.collection('farm_tanks').findOne({ id: tank })).toMatchObject({ currentFishCount: 2 });

    const commands = [0, 1].map(() => ({ ...example(), paymentMethod: 'bank_transfer', lines: [line(guppy, 2, '5.25')] }));
    const results = await Promise.all(commands.map(request));
    expect(results.map(item => item.status).sort()).toEqual([201, 409]);
    expect(await db.collection('fish_batches').findOne({ id: guppy })).toMatchObject({ remainingQuantity: '0', status: 'depleted' });
    expect(await db.collection('farm_tanks').findOne({ id: tank })).toMatchObject({ currentFishCount: 0 });
    expect(await db.collection('fish_batches').findOne({ id: shopFish })).toMatchObject({ remainingQuantity: '9' });

    const entries = await db.collection('journal_entries').find().toArray();
    expect(entries.map(entry => entry.divisionId)).toEqual([farm, farm]);
    expect(entries.map(entry => entry.lines[0].accountId).sort()).toEqual(['account-1000', 'account-1010']);
    expect(await db.collection('sales').countDocuments()).toBe(0);
    const drawer = await db.collection('cash_sessions').find().toArray();
    expect(drawer.map(row => row.cashSales.toString())).toEqual(['4.00', '4.00', '4.00']);
    const day = now().toISOString().slice(0, 10);
    const bounds = { range: { from: day, to: day }, start: new Date(Date.now() - 60000), endExclusive: new Date(Date.now() + 60000) };
    const [farmReport, shopReport, serviceReport] = await Promise.all([
      readDivisionPerformance(db, farm, bounds), readDivisionPerformance(db, shop, bounds), readDivisionPerformance(db, service, bounds)
    ]);
    expect(farmReport).toMatchObject({ grossSales: '33.25', income: '33.25', directCosts: '0.00', expenses: '3.00', profit: '30.25' });
    expect(shopReport.income).toBe('0.00');
    expect(serviceReport.income).toBe('0.00');
    const different = { ...bounds, start: new Date(Date.now() + 86400000), endExclusive: new Date(Date.now() + 172800000) };
    expect((await readDivisionPerformance(db, farm, different)).income).toBe('0.00');
  } finally {
    auth.mockReset();
    await db.dropDatabase().finally(() => client.close());
  }
}, 20000);

it.runIf(Number.isInteger(port) && port > 0 && port < 65536)('records cheque and credit once and rolls back stock and debt when credit or the journal is rejected', async () => {
  const client = await MongoClient.connect('mongodb://127.0.0.1:' + port + '/?directConnection=true', { serverSelectionTimeoutMS: 5000 });
  const db = client.db('bw_farm_tender_test_' + uid().replaceAll('-', ''));
  const d = Decimal128.fromString, farm = 'fish-farm';
  const actor = { id: uid(), role: 'manager' }, tank = uid(), batch = uid(), customerId = uid(), archivedId = uid();
  auth.mockResolvedValue({ user: actor, database: db });
  try {
    await db.collection('farm_tanks').insertOne({ id: tank, divisionId: farm, status: 'active', currentFishCount: 6, name: 'Synthetic tank' });
    await db.collection('fish_batches').insertOne({ id: batch, divisionId: farm, status: 'active', remainingQuantity: '6', tankId: tank, batchCode: 'QA-F01', species: 'Guppy' });
    await db.collection('customers').insertMany([
      { id: customerId, name: 'Synthetic credit customer', active: true, creditLimit: d('50.00') },
      { id: archivedId, name: 'Archived synthetic customer', active: false, creditLimit: d('50.00') }
    ]);
    await db.collection('customer_balances').insertOne({ customerId, balance: d('15.00') });
    await db.collection('chart_of_accounts').insertMany(['account-1100', 'account-4000'].map(id => ({ id, active: true })));
    const draft = { ...example(), paymentMethod: 'credit', customerId, lines: [{ batchId: batch, quantity: 1, unitPrice: '30.00' }] };
    const balance = async () => String((await db.collection('customer_balances').findOne({ customerId }))?.balance);
    const count = async () => (await db.collection('farm_tanks').findOne({ id: tank }))?.currentFishCount;
    expect((await request({ ...draft, customerId: archivedId })).status).toBe(409);
    expect((await request({ ...draft, lines: [{ ...draft.lines[0], quantity: 2 }] })).status).toBe(409);
    expect(await count()).toBe(6);
    expect(await balance()).toBe('15.00');

    await db.collection('chart_of_accounts').updateOne({ id: 'account-1100' }, { $set: { active: false } });
    expect((await request(draft)).status).toBe(503);
    expect(await count()).toBe(6);
    expect(await balance()).toBe('15.00');
    expect(await db.collection('farm_events').countDocuments()).toBe(0);
    expect(await db.collection('farm_sales').countDocuments()).toBe(0);
    await db.collection('chart_of_accounts').updateOne({ id: 'account-1100' }, { $set: { active: true } });

    expect((await request(draft)).status).toBe(201);
    expect((await request(draft)).status).toBe(200);
    expect(await balance()).toBe('45.00');
    const credit = await db.collection('farm_sales').findOne({ id: draft.saleId });
    expect(credit).toMatchObject({ id: draft.saleId, _id: draft.saleId, customerId, paymentStatus: 'credit', customerName: 'Synthetic credit customer', dueAmount: d('30.00') });
    expect((await db.collection('journal_entries').findOne({ transactionId: 'farm-sale:' + draft.saleId }))?.lines[0]).toMatchObject({ accountId: 'account-1100', debit: d('30.00') });

    const cheque = { ...draft, saleId: uid(), paymentMethod: 'cheque', reference: 'QA-CHEQUE' };
    expect((await request(cheque)).status).toBe(201);
    expect((await request(cheque)).status).toBe(200);
    expect(await count()).toBe(4);
    expect(await balance()).toBe('45.00');
    expect(await db.collection('farm_sales').findOne({ id: cheque.saleId })).toMatchObject({ paymentStatus: 'unverified', dueAmount: d('0.00'), reference: 'QA-CHEQUE' });
    expect((await db.collection('journal_entries').findOne({ transactionId: 'farm-sale:' + cheque.saleId }))?.lines[0]).toMatchObject({ accountId: 'account-1030', debit: d('30.00') });
    expect(await db.collection('cash_sessions').countDocuments()).toBe(0);
    expect(await db.collection('sales').countDocuments()).toBe(0);
    expect(await db.collection('journal_entries').countDocuments()).toBe(2);
  } finally {
    auth.mockReset();
    await db.dropDatabase().finally(() => client.close());
  }
}, 20000);
