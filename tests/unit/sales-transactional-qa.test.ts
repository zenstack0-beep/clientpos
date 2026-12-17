import { randomUUID } from 'node:crypto';
import { Decimal128, MongoClient, type Db } from 'mongodb';
import Decimal from 'decimal.js';
import { readSaleReturnTotals } from '@/modules/shop/return-totals';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { POST as lookupCustomer } from '@/app/api/sales/customer-lookup/route';
import { GET as listSales, POST as postSale } from '@/app/api/sales/route';
import { POST as postReturn } from '@/app/api/sales/[saleId]/returns/route';
import { GET as getPaymentBalance, POST as postPayment } from '@/app/api/payments/customer/route';
import { readCustomerStatement } from '@/modules/accounting/statement-reader';
import { ensureSaleReturnIndexes } from '@/migrations/0009-sale-returns';

const auth = vi.hoisted(() => ({ context: undefined as unknown }));
vi.mock('@/lib/auth/current-user', () => ({ getAuthenticatedUser: async () => auth.context }));

const d = Decimal128.fromString;
const divisionId = 'aquarium-shop';
const productId = randomUUID(), customerId = randomUUID(), staleId = randomUUID();
const actorId = randomUUID();
const user = { id: actorId, role: 'manager' };
const role = (value: string) => { user.role = value; };
const makeRequest = (path: string, body: object) => new Request('http://localhost' + path, {
  method: 'POST', headers: { origin: 'http://localhost', 'content-type': 'application/json' }, body: JSON.stringify(body)
});
const tender = { method: 'bank_transfer', amount: '1200.00' };
const saleFixture = () => ({
  saleId: randomUUID(), divisionId, locationId: divisionId, items: [{ productId, quantity: '1' }]
});

describe.skipIf(process.env.BW_SALES_LOCAL_QA !== '1')('Blue Water POS transaction regression QA', () => {
  const client = new MongoClient('mongodb://127.0.0.1:29161/?replicaSet=bwaqa1211', { serverSelectionTimeoutMS: 2000 });
  let db: Db;
  const balance = () => db.collection('customer_balances').findOne({ customerId });
  const stock = () => db.collection('stock_balances').findOne({ productId, locationId: divisionId });
  beforeAll(async () => {
    await client.connect();
    db = client.db('blue_water_qa_sales_' + randomUUID().replaceAll('-', ''));
    auth.context = { user, database: db };
    await db.collection('divisions').insertOne({ id: divisionId, active: true });
    await db.collection('inventory_locations').insertOne({ id: divisionId, active: true, divisionIds: [divisionId] });
    await db.collection<{ _id: string; units: { id: string; precision: number }[] }>('catalog_config').insertOne({ _id: 'main', units: [{ id: 'each', precision: 0 }] });
    await db.collection('products').insertOne({ id: productId, name: 'Fixture stock', sku: 'qa', active: true, trackStock: true, type: 'equipment', unitId: 'each', retailPrice: d('1200') });
    await db.collection<{ _id: string } & Record<string, unknown>>('stock_balances').insertOne({
      _id: [productId, divisionId].join('|'), productId, locationId: divisionId, onHand: d('5'), reserved: d('0'),
      offlineAllocated: d('0'), weightedAverageCost: d('700'), stockValue: d('3500'), revision: 1
    });
    await db.collection('customers').insertMany([
      { id: customerId, name: 'QA active customer', active: true, type: 'retail', phone: '+94 (78) 100 2456', creditLimit: d('2000.00') },
      { id: staleId, name: 'QA inactive cached customer', active: false, type: 'retail', phone: '0781002456', creditLimit: d('2000.00') }
    ]);
    await db.collection('chart_of_accounts').insertMany(['1010','1100','1200','4000','5000'].map(code => ({ id: 'account-' + code, active: true })));
  }, 20_000);
  afterAll(async () => {
    if (db) await db.dropDatabase();
    await client.close();
  }, 20_000);

  it('posts a same-tender bank declaration without verifying it, restoring original cost exactly once', async () => {
    const sale = saleFixture();
    const original = await postSale(makeRequest('/api/sales', { ...sale, payments: [tender] }));
    expect(original.status, JSON.stringify(await original.clone().json())).toBe(201);
    expect((await db.collection('sales').findOne({ id: sale.saleId }))?.payments[0].status).toBe('unverified');
    expect(Number(String((await stock())?.onHand))).toBe(4);
    expect(String((await stock())?.stockValue)).toBe('2800.00');

    const path = '/api/sales/' + sale.saleId + '/returns';
    const request = { saleId: sale.saleId, returnId: randomUUID(), divisionId, lines: [{ lineIndex: 0, quantity: '1' }], refundMethod: 'bank_transfer', reason: 'Synthetic return' };
    const params = { params: Promise.resolve({ saleId: sale.saleId }) };
    const returnsAccount = db.collection('chart_of_accounts');
    await returnsAccount.insertOne({ id: 'account-4100', active: false });
    const inactiveAccount = await postReturn(makeRequest(path, request), params);
    expect(inactiveAccount.status).toBe(409);
    expect((await returnsAccount.findOne({ id: 'account-4100' }))?.active).toBe(false);
    expect(await db.collection('sale_returns').countDocuments()).toBe(0);
    expect(Number(String((await stock())?.onHand))).toBe(4);
    expect(await db.collection('inventory_movements').countDocuments({ operationId: request.returnId })).toBe(0);

    await ensureSaleReturnIndexes(db);
    await returnsAccount.deleteOne({ id: 'account-4100' });

    const posted = await postReturn(makeRequest(path, request), params);
    expect(posted.status, JSON.stringify(await posted.clone().json())).toBe(201);
    expect(await returnsAccount.findOne({ id: 'account-4100' })).toMatchObject({ _id: 'blue-water-system-account-4100', active: true, contraRevenue: true, system: true });
    expect(await returnsAccount.countDocuments({ id: 'account-4100' })).toBe(1);
    const returnDoc = await db.collection('sale_returns').findOne({ id: request.returnId });
    expect(returnDoc?.refundStatus).toBe('unverified');
    expect(String(returnDoc?.refundAmount)).toBe('1200.00');
    expect(Number(String((await stock())?.onHand))).toBe(5);
    expect(String((await stock())?.stockValue)).toBe('3500.00');
    const replay = await postReturn(makeRequest(path, request), params);
    expect(replay.status).toBe(200);
    const extra = await postReturn(makeRequest(path, { ...request, returnId: randomUUID() }), params);
    expect(extra.status).toBe(409);
    expect(Number(String((await stock())?.onHand))).toBe(5);
    expect(await db.collection('inventory_movements').countDocuments({ operationId: request.returnId, totalCost: d('700.00') })).toBe(1);
    expect(await db.collection('journal_entries').countDocuments({ transactionId: request.returnId })).toBe(1);
  }, 20_000);

  it('records a damaged return without increasing inventory or reversing its cost', async () => {
    const sale = saleFixture();
    const original = await postSale(makeRequest('/api/sales', { ...sale, payments: [tender] }));
    expect(original.status, JSON.stringify(await original.clone().json())).toBe(201);
    const before = await stock();
    const returnId = randomUUID();
    const path = '/api/sales/' + sale.saleId + '/returns';
    const response = await postReturn(makeRequest(path, { returnId, saleId: sale.saleId, divisionId,
      lines: [{ lineIndex: 0, quantity: '1', restock: false }], refundMethod: 'bank_transfer', reason: 'Damaged fixture' }),
      { params: Promise.resolve({ saleId: sale.saleId }) });
    expect(response.status, JSON.stringify(await response.clone().json())).toBe(201);
    expect(String((await stock())?.onHand)).toBe(String(before?.onHand));
    expect(String((await stock())?.stockValue)).toBe(String(before?.stockValue));
    expect(await db.collection('inventory_movements').countDocuments({ operationId: returnId })).toBe(0);
    expect((await db.collection('sale_returns').findOne({ id: returnId }))?.lines[0].restock).toBe(false);
    const journal = await db.collection('journal_entries').findOne({ transactionId: returnId });
    expect(journal?.lines.map((line: { accountId: string }) => line.accountId)).toEqual(['account-4100', 'account-1010']);
  }, 20_000);

  it('uses the current active ID from phone lookup, then posts LKR 1200 credit and LKR 400 receipt leaving 800', async () => {
    const sale = saleFixture();
    const lookup = await lookupCustomer(makeRequest('/api/sales/customer-lookup', { phone: '0781002456' }));
    expect(lookup.status).toBe(200);
    const { customer } = await lookup.json();
    expect(customer).toMatchObject({ id: customerId, creditLimit: '2000.00' });

    const stale = await postSale(makeRequest('/api/sales', { ...sale, customerId: staleId }));
    expect(stale.status).toBe(400);
    expect(await stale.json()).toEqual({ error: 'This customer is unavailable.' });
    role('cashier');
    try {
      const denied = await postSale(makeRequest('/api/sales', { ...sale, customerId }));
      expect(denied.status).toBe(400);
      expect(await denied.json()).toEqual({ error: 'Your role cannot create a credit sale.' });
    } finally { role('manager'); }
    expect(await db.collection('sales').findOne({ id: sale.saleId })).toBeNull();
    const posted = await postSale(makeRequest('/api/sales', { ...sale, customerId: customer.id }));
    expect(posted.status, JSON.stringify(await posted.clone().json())).toBe(201);
    expect((await posted.json()).sale).toMatchObject({ totalAmount: '1200.00', paidAmount: '0.00', dueAmount: '1200.00' });
    expect(String((await balance())?.balance)).toBe('1200.00');
    expect((await readCustomerStatement(db, customerId)).statement.closingBalance).toBe('1200.00');

    const overLimit = await postSale(makeRequest('/api/sales', { ...saleFixture(), customerId }));
    expect(overLimit.status).toBe(400);
    expect(await overLimit.json()).toEqual({ error: 'This sale exceeds the customer credit limit.' });

    const receipt = await postPayment(makeRequest('/api/payments/customer', { paymentId: randomUUID(), divisionId, customerId, method: 'bank_transfer', amount: '400.00' }));
    expect(receipt.status, JSON.stringify(await receipt.clone().json())).toBe(201);
    expect((await receipt.json()).payment).toMatchObject({ appliedAmount: '400.00', advanceAmount: '0.00' });
    expect(String((await balance())?.balance)).toBe('800.00');
    expect((await readCustomerStatement(db, customerId)).statement.closingBalance).toBe('800.00');
    const sales = await listSales(new Request('http://localhost/api/sales'));
    const results = (await sales.json()).sales as Array<{ id: string; dueAmount: string }>;
    expect(results.find(invoice => invoice.id === sale.saleId)?.dueAmount).toBe('800.00');
  }, 20_000);
  it('reads a current customer balance and shows the remaining LKR 500 after a partial receipt', async () => {
    const testCustomer = randomUUID();
    const testProduct = randomUUID();
    await db.collection('customers').insertOne({ id: testCustomer, name: 'QA partial balance', active: true, type: 'retail', creditLimit: d('2000') });
    await db.collection('products').insertOne({ id: testProduct, name: 'QA non-stock item', sku: 'QA-PARTIAL', active: true, trackStock: false, type: 'equipment', unitId: 'each', retailPrice: d('1000'), cost: d('0') });
    const sale = { ...saleFixture(), customerId: testCustomer, items: [{ productId: testProduct, quantity: '1' }] };
    const posted = await postSale(makeRequest('/api/sales', sale));
    expect(posted.status, JSON.stringify(await posted.clone().json())).toBe(201);
    const getBalance = (id: string) => getPaymentBalance(new Request('http://localhost/api/payments/customer?customerId=' + encodeURIComponent(id)));
    const before = await getBalance(testCustomer);
    expect(before.headers.get('cache-control')).toBe('private, no-store');
    expect(await before.json()).toEqual({ customerId: testCustomer, outstandingAmount: '1000.00' });
    const draft = { paymentId: randomUUID(), divisionId, customerId: testCustomer, method: 'bank_transfer', amount: '500.00' };
    const receipt = await postPayment(makeRequest('/api/payments/customer', draft));
    expect(receipt.status, JSON.stringify(await receipt.clone().json())).toBe(201);
    expect((await receipt.json()).payment).toMatchObject({ amount: '500.00', appliedAmount: '500.00', advanceAmount: '0.00' });
    expect((await postPayment(makeRequest('/api/payments/customer', draft))).status).toBe(200);
    expect(await (await getBalance(testCustomer)).json()).toEqual({ customerId: testCustomer, outstandingAmount: '500.00' });
    expect((await readCustomerStatement(db, testCustomer)).statement.closingBalance).toBe('500.00');
    expect((await getBalance('invalid')).status).toBe(400);
    expect((await getBalance(randomUUID())).status).toBe(404);
    try { role('farm_operator'); expect((await getBalance(testCustomer)).status).toBe(403); }
    finally { role('manager'); }
  }, 20_000);
  it('books every cent when selling out and restores that exact inventory value on returns', async () => {
    const testProductId = randomUUID();
    const balanceId = testProductId + '|' + divisionId;
    const balances = db.collection<{ _id: string; onHand: Decimal128; stockValue: Decimal128 } & Record<string, unknown>>('stock_balances');
    await db.collection('products').insertOne({
      id: testProductId, name: 'Cent residue fixture', sku: 'qa-' + testProductId, active: true, trackStock: true, type: 'equipment', unitId: 'each', retailPrice: d('10.00')
    });
    await balances.insertOne({
      _id: balanceId, productId: testProductId, locationId: divisionId, onHand: d('3'), reserved: d('0'),
      offlineAllocated: d('0'), weightedAverageCost: d('3.33333333'), stockValue: d('10.00'), revision: 1
    });
    const postedSales: string[] = [];
    const journalDelta = async (id: string, accountId: string) => {
      const journal = await db.collection<{ transactionId: string; lines: { accountId: string; debit: Decimal128; credit: Decimal128 }[] }>('journal_entries').findOne({ transactionId: id });
      const line = journal?.lines.find(row => row.accountId === accountId);
      return new Decimal(line?.debit.toString() ?? '0').minus(line?.credit.toString() ?? '0');
    };
    const remainingValues = ['6.67', '3.33', '0.00'];
    let inventoryLedger = new Decimal('10.00');
    for (const value of remainingValues) {
      const sale = { ...saleFixture(), items: [{ productId: testProductId, quantity: '1' }], payments: [{ method: 'bank_transfer', amount: '10.00' }] };
      const response = await postSale(makeRequest('/api/sales', sale));
      expect(response.status, JSON.stringify(await response.clone().json())).toBe(201);
      postedSales.push(sale.saleId);
      const inventory = await journalDelta(sale.saleId, 'account-1200');
      const cogs = await journalDelta(sale.saleId, 'account-5000');
      expect(cogs.add(inventory).toFixed(2)).toBe('0.00');
      expect(String((await db.collection('inventory_movements').findOne({ operationId: sale.saleId }))?.totalCost)).toBe(cogs.toFixed(2));
      expect(String((await db.collection('sales').findOne({ id: sale.saleId }))?.costOfGoodsSold)).toBe(cogs.toFixed(2));
      inventoryLedger = inventoryLedger.plus(inventory);
      expect(String((await balances.findOne({ _id: balanceId }))?.stockValue)).toBe(value);
      expect(inventoryLedger.toFixed(2)).toBe(value);
    }
    expect(Number(String((await balances.findOne({ _id: balanceId }))?.onHand))).toBe(0);

    for (const saleId of postedSales) {
      const returnId = randomUUID();
      const path = '/api/sales/' + saleId + '/returns';
      const response = await postReturn(makeRequest(path, { returnId, saleId, divisionId,
        lines: [{ lineIndex: 0, quantity: '1' }], refundMethod: 'bank_transfer', reason: 'QA exact cost return' }),
        { params: Promise.resolve({ saleId }) });
      expect(response.status, JSON.stringify(await response.clone().json())).toBe(201);
      const inventory = await journalDelta(returnId, 'account-1200');
      expect(inventory.plus(await journalDelta(saleId, 'account-1200')).toFixed(2)).toBe('0.00');
      inventoryLedger = inventoryLedger.plus(inventory);
      expect(String((await balances.findOne({ _id: balanceId }))?.stockValue)).toBe(inventoryLedger.toFixed(2));
    }
    expect(Number(String((await balances.findOne({ _id: balanceId }))?.onHand))).toBe(3);
    expect(inventoryLedger.toFixed(2)).toBe('10.00');
  }, 20_000);

  it('reads every prior return for invoice control limits even when only 200 are displayed', async () => {
    const saleId = randomUUID();
    await db.collection('sale_returns').insertMany(Array.from({ length: 205 }, (_, i) => ({
      id: randomUUID(), returnNumber: 'QA-HISTORY-' + i, saleId, refundMethod: i === 0 ? 'customer_credit' : 'bank_transfer',
      refundAmount: d('1.10'), receivableApplied: d(i === 0 ? '0.60' : '0.00'), occurredAt: new Date(i + 1),
      lines: [{ lineIndex: 0, quantity: d('1.000'), netAmount: d('1.10'), costAmount: d('0.03') }]
    })));
    await db.collection('sale_returns').insertOne({
      id: randomUUID(), returnNumber: 'QA-HISTORY-OTHER', saleId: randomUUID(), refundMethod: 'bank_transfer', refundAmount: d('999.00'),
      lines: [{ lineIndex: 0, quantity: d('99'), netAmount: d('999.00'), costAmount: d('99.00') }]
    });
    expect(await db.collection('sale_returns').find({ saleId }).sort({ occurredAt: -1 }).limit(200).toArray()).toHaveLength(200);
    const totals = await readSaleReturnTotals(db, saleId);
    expect(totals.lines.map(row => [row._id, String(row.quantity), String(row.netAmount), String(row.costAmount)]))
      .toEqual([[0, '205.000', '225.50', '6.15']]);
    expect(Object.fromEntries(totals.tenders.map(row => [row._id, [String(row.refundAmount), String(row.receivableApplied)]])))
      .toEqual({ bank_transfer: ['224.40', '0.00'], customer_credit: ['1.10', '0.60'] });
    expect(await readSaleReturnTotals(db, randomUUID())).toEqual({ lines: [], tenders: [] });
  }, 20_000);

  it('records and idempotently refunds a cheque without changing the cash drawer or bank account', async () => {
    const sale = { ...saleFixture(), payments: [{ method: 'cheque', amount: '1200.00' }] };
    const drawerCount = await db.collection('cash_sessions').countDocuments();
    const pay = await postSale(makeRequest('/api/sales', sale));
    expect(pay.status, JSON.stringify(await pay.clone().json())).toBe(201);
    expect((await postSale(makeRequest('/api/sales', sale))).status).toBe(200);
    expect((await db.collection('sales').findOne({ id: sale.saleId }))?.payments[0]).toMatchObject({ method: 'cheque', status: 'unverified' });
    const path = '/api/sales/' + sale.saleId + '/returns';
    const draft = { returnId: randomUUID(), saleId: sale.saleId, divisionId, lines: [{ lineIndex: 0, quantity: '1' }], refundMethod: 'cheque', reason: 'Synthetic cheque return' };
    const params = { params: Promise.resolve({ saleId: sale.saleId }) };
    const refunded = await postReturn(makeRequest(path, draft), params);
    expect(refunded.status, JSON.stringify(await refunded.clone().json())).toBe(201);
    expect((await postReturn(makeRequest(path, draft), params)).status).toBe(200);
    expect((await db.collection('sale_returns').findOne({ id: draft.returnId }))?.refundStatus).toBe('unverified');
    const journals = db.collection('journal_entries');
    for (const [transactionId, debit, credit] of [[sale.saleId, '1200.00', '0.00'], [draft.returnId, '0.00', '1200.00']]) {
      expect(await journals.countDocuments({ transactionId })).toBe(1);
      const accounts = (await journals.findOne({ transactionId }))?.lines;
      expect(accounts.find((entry: { accountId: string }) => entry.accountId === 'account-1030')).toMatchObject({ debit: d(debit), credit: d(credit) });
      expect(accounts.map((entry: { accountId: string }) => entry.accountId)).not.toEqual(expect.arrayContaining(['account-1000']));
      expect(accounts.map((entry: { accountId: string }) => entry.accountId)).not.toEqual(expect.arrayContaining(['account-1010']));
    }
    expect(await db.collection('chart_of_accounts').countDocuments({ id: 'account-1030' })).toBe(1);
    expect(await db.collection('cash_sessions').countDocuments()).toBe(drawerCount);
  }, 20_000);

});
