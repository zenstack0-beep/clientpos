import { randomUUID } from 'node:crypto';
import { Decimal128, MongoClient, type Db } from 'mongodb';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { POST as postSale } from '@/app/api/sales/route';
import { POST as postReturn } from '@/app/api/sales/[saleId]/returns/route';
import { POST as postAdjust } from '@/app/api/sales/[saleId]/adjust/route';
import { POST as postVoid } from '@/app/api/sales/[saleId]/void/route';
import { POST as postReceipt } from '@/app/api/payments/customer/route';
import { readCustomerStatement } from '@/modules/accounting/statement-reader';
import { createSaleInTransaction } from '@/modules/shop/sales';
import { canReverseShopSale, reverseShopSaleInTransaction } from '@/modules/shop/sale-reversal';
import { saleReversalSchema } from '@/lib/validation/sale-reversal';
import { saleSchema } from '@/lib/validation/sale';
import { ensureOperationalIndexes } from '@/migrations/0004-operational-indexes';
import { ensureSaleReturnIndexes } from '@/migrations/0009-sale-returns';

const auth = vi.hoisted(() => ({ context: undefined as unknown }));
vi.mock('@/lib/auth/current-user', () => ({ getAuthenticatedUser: async () => auth.context }));

const d = Decimal128.fromString;
const shop = 'aquarium-shop', service = 'aquarium-service';
const manager = { id: randomUUID(), role: 'manager' };
const deviceId = randomUUID(), drawerId = randomUUID(), productId = randomUUID();
const replacementActor = { ...manager, deviceId };

function request(path: string, data: object, withDevice = false) {
  return new Request('http://localhost' + path, {
    method: 'POST', headers: { origin: 'http://localhost', 'Content-Type': 'application/json', ...(withDevice ? { 'x-blue-water-device-id': deviceId } : {}) },
    body: JSON.stringify(data)
  });
}
const callVoid = (saleId: string, input: object, withDevice = false) => postVoid(request('/api/sales/' + saleId + '/void', input, withDevice), { params: Promise.resolve({ saleId }) });

describe('invoice reversal validation', () => {
  it('validates the exact void request and does not allow cashier or accountant voids', () => {
    const reversalId = randomUUID();
    expect(saleReversalSchema.parse({ reversalId, reason: '  Cancelled order  ' }).reason).toBe('Cancelled order');
    expect(saleReversalSchema.safeParse({ reversalId, reason: 'x' }).success).toBe(false);
    expect(saleReversalSchema.safeParse({ reversalId, reason: 'Cancelled', divisionId: service }).success).toBe(false);
    expect(['owner', 'manager', 'cashier', 'accountant'].map(canReverseShopSale)).toEqual([true, true, false, false]);
  });
});

describe.skipIf(process.env.BW_REVERSAL_LOCAL_QA !== '1')('Shop invoice reversal on isolated MongoDB', () => {
  const port = Number(process.env.BW_REVERSAL_LOCAL_MONGO_PORT || 29484);
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('Expected a local replica port.');
  const client = new MongoClient(`mongodb://127.0.0.1:${port}/?directConnection=true`, { serverSelectionTimeoutMS: 2000 });
  let db: Db;
  const stock = () => db.collection('stock_balances').findOne({ productId, locationId: shop });
  const sale = (id: string) => db.collection('sales').findOne({ id });
  const drawer = () => db.collection('cash_sessions').findOne({ id: drawerId });
  const balance = (customerId: string) => db.collection('customer_balances').findOne({ customerId });
  const makeCustomer = async () => {
    const id = randomUUID();
    await db.collection('customers').insertOne({ id, name: 'Fixture customer', creditLimit: d('10000'), type: 'retail', active: true });
    return id;
  };
  const draftSale = (extra: object = {}) => ({ saleId: randomUUID(), divisionId: shop, locationId: shop, items: [{ productId, quantity: '1' }], ...extra });
  async function create(input: ReturnType<typeof draftSale>, withDevice = false) {
    const response = await postSale(request('/api/sales', input, withDevice));
    expect(response.status, JSON.stringify(await response.clone().json())).toBe(201);
    return input.saleId;
  }

  beforeAll(async () => {
    await client.connect();
    db = client.db('blue_water_qa_void_' + randomUUID().replaceAll('-', ''));
    auth.context = { user: manager, database: db };
    await ensureOperationalIndexes(db);
    await ensureSaleReturnIndexes(db);
    await db.collection('divisions').insertMany([{ id: shop, active: true }, { id: service, active: true }]);
    await db.collection('inventory_locations').insertMany([{ id: shop, active: true, divisionIds: [shop] }, { id: service, active: true, divisionIds: [service] }]);
    await db.collection<{ _id: string } & Record<string, unknown>>('catalog_config').insertOne({ _id: 'main', units: [{ id: 'each', precision: 0 }] });
    await db.collection('products').insertOne({ id: productId, name: 'Fixture stock', sku: 'qa-reversal', skuNormalized: 'qa-reversal', active: true, trackStock: true, type: 'equipment', unitId: 'each', retailPrice: d('1200') });
    await db.collection<{ _id: string } & Record<string, unknown>>('stock_balances').insertOne({
      _id: productId + '|' + shop, productId, locationId: shop, onHand: d('10'), reserved: d('0'), offlineAllocated: d('0'), weightedAverageCost: d('700'), stockValue: d('7000'), revision: 1
    });
    await db.collection<{ _id: string } & Record<string, unknown>>('sync_devices').insertOne({ _id: deviceId, userId: manager.id, active: true });
    await db.collection('cash_sessions').insertOne({ id: drawerId, cashierUserId: manager.id, deviceId, divisionId: shop, locationId: shop, status: 'open', openingCash: d('200'), cashSales: d('0'), cashRefunds: d('0') });
    await db.collection('chart_of_accounts').insertMany(['1000', '1010', '1100', '1200', '2100', '4000', '5000'].map(code => ({ id: 'account-' + code, active: true })));
  }, 30_000);

  afterAll(async () => {
    if (db) await db.dropDatabase();
    await client.close();
  });

  it('restores exact stock and original applied cash once, leaving the original invoice and journal amounts untouched', async () => {
    const saleId = await create(draftSale({ cashSessionId: drawerId, payments: [{ method: 'cash', amount: '1300.00' }] }), true);
    const old = await sale(saleId), journal = await db.collection('journal_entries').findOne({ transactionId: saleId });
    expect(String(old?.cashChangeAmount)).toBe('100.00');
    expect(String((await stock())?.onHand)).toBe('9.000');
    expect(String((await drawer())?.cashSales)).toBe('1200.00');
    const reversalId = randomUUID(), reason = 'Cancelled fixture';
    const missingDrawer = await callVoid(saleId, { reversalId, reason });
    expect(missingDrawer.status).toBe(409);
    expect((await sale(saleId))?.reversal).toBeUndefined();
    expect((await callVoid(saleId, { reversalId, reason, cashSessionId: drawerId })).status).toBe(403);

    const payload = { reversalId, reason, cashSessionId: drawerId };
    const posted = await callVoid(saleId, payload, true);
    expect(posted.status, JSON.stringify(await posted.clone().json())).toBe(201);
    expect((await posted.json()).reversal).toMatchObject({ reversalId, saleId, cashAmount: '1200.00', dueAmount: '0.00', kind: 'void', duplicate: false });
    const changed = await sale(saleId);
    expect(changed).toMatchObject({ void: true, status: 'void', revision: 2, reversal: { reversalId, kind: 'void' }, items: old?.items, paidAmount: old?.paidAmount, totalAmount: old?.totalAmount });
    expect(await db.collection('journal_entries').findOne({ transactionId: saleId })).toEqual(journal);
    const inverse = await db.collection('journal_entries').findOne({ transactionId: reversalId });
    expect(inverse?.lines.map((line: { accountId: string; debit: Decimal128; credit: Decimal128 }) => [line.accountId, String(line.debit), String(line.credit)])).toEqual([
      ['account-1000','0.00','1200.00'],['account-4000','1200.00','0.00'],['account-5000','0.00','700.00'],['account-1200','700.00','0.00']
    ]);
    expect(Number(String((await stock())?.onHand))).toBe(10);
    expect(String((await stock())?.stockValue)).toBe('7000.00');
    expect(String((await drawer())?.cashRefunds)).toBe('1200.00');
    const replay = await callVoid(saleId, payload, true);
    expect(replay.status).toBe(200);
    expect((await replay.json()).reversal.duplicate).toBe(true);
    expect((await callVoid(saleId, { ...payload, reason: 'Different reason' }, true)).status).toBe(409);
    expect((await callVoid(saleId, { ...payload, reversalId: randomUUID() }, true)).status).toBe(409);
    expect(await db.collection('sale_reversals').countDocuments({ saleId })).toBe(1);
    const returnAttempt = await postReturn(request('/api/sales/' + saleId + '/returns', { returnId: randomUUID(), saleId, divisionId: shop, lines: [{ lineIndex: 0, quantity: '1' }], refundMethod: 'bank_transfer', reason: 'Already voided' }), { params: Promise.resolve({ saleId }) });
    expect(returnAttempt.status).toBe(409);
    expect((await returnAttempt.json()).error).toContain('voided');
  }, 30_000);

  it('removes only the reversed unpaid receivable and never allocates future payments to it', async () => {
    const customerId = await makeCustomer();
    const first = await create(draftSale({ customerId }));
    const second = await create(draftSale({ customerId }));
    expect(String((await balance(customerId))?.balance)).toBe('2400.00');
    expect((await callVoid(first, { reversalId: randomUUID(), reason: 'Credit fixture cancelled' })).status).toBe(201);
    expect(String((await balance(customerId))?.balance)).toBe('1200.00');
    const statement = await readCustomerStatement(db, customerId);
    expect(statement.statement.closingBalance).toBe('1200.00');
    expect(statement.statement.rows.some(row => row.description === 'Invoice voided')).toBe(true);

    const paymentId = randomUUID();
    const received = await postReceipt(request('/api/payments/customer', { paymentId, customerId, divisionId: shop, amount: '400', method: 'bank_transfer' }));
    expect(received.status, JSON.stringify(await received.clone().json())).toBe(201);
    expect(await db.collection('payment_allocations').countDocuments({ paymentId, saleId: first })).toBe(0);
    expect(await db.collection('payment_allocations').countDocuments({ paymentId, saleId: second })).toBe(1);
    expect((await callVoid(second, { reversalId: randomUUID(), reason: 'Has later allocation' })).status).toBe(409);
    expect((await sale(second))?.reversal).toBeUndefined();
    expect(String((await balance(customerId))?.balance)).toBe('800.00');
  }, 30_000);

  it('rejects external tenders, legacy account snapshots, previous returns and service invoices without side effects', async () => {
    const ext = await create(draftSale({ payments: [{ method: 'bank_transfer', amount: '1200' }] }));
    const reversed = await callVoid(ext, { reversalId: randomUUID(), reason: 'External transfer' });
    expect(reversed.status).toBe(409);
    expect((await reversed.json()).error).toContain('separate reconciliation');
    const customerId = await makeCustomer();
    const withReturn = await create(draftSale({ customerId }));
    const ret = await postReturn(request('/api/sales/' + withReturn + '/returns', { returnId: randomUUID(), saleId: withReturn, divisionId: shop, lines: [{ lineIndex: 0, quantity: '1' }], refundMethod: 'customer_credit', reason: 'Prior return' }), { params: Promise.resolve({ saleId: withReturn }) });
    expect(ret.status, JSON.stringify(await ret.clone().json())).toBe(201);
    const guard = await callVoid(withReturn, { reversalId: randomUUID(), reason: 'Already returned' });
    expect(guard.status).toBe(409);
    expect((await guard.json()).error).toContain('prior returns');
    const legacy = await create(draftSale({ customerId }));
    await db.collection('journal_entries').updateOne({ transactionId: legacy }, { $unset: { immutable: '' } });
    expect((await callVoid(legacy, { reversalId: randomUUID(), reason: 'Missing journal integrity' })).status).toBe(409);
    expect((await sale(legacy))?.reversal).toBeUndefined();
    const notShop = randomUUID();
    await db.collection('sales').insertOne({ id: notShop, invoiceNumber: 'TEST-SERVICE', divisionId: service });
    expect((await callVoid(notShop, { reversalId: randomUUID(), reason: 'Service is out of scope' })).status).toBe(404);
    auth.context = { user: { ...manager, role: 'cashier' }, database: db };
    try { expect((await callVoid(ext, { reversalId: randomUUID(), reason: 'Not authorized' })).status).toBe(403); }
    finally { auth.context = { user: manager, database: db }; }
  }, 30_000);

  it('serializes concurrent voids and never leaves a receipt allocated to a reversed invoice', async () => {
    const raceCustomer = await makeCustomer();
    const saleId = await create(draftSale({ customerId: raceCustomer }));
    const [a, b] = await Promise.all([
      callVoid(saleId, { reversalId: randomUUID(), reason: 'First concurrent request' }),
      callVoid(saleId, { reversalId: randomUUID(), reason: 'Second concurrent request' })
    ]);
    expect([a.status, b.status].sort()).toEqual([201, 409]);
    expect(await db.collection('sale_reversals').countDocuments({ saleId })).toBe(1);
    expect(String((await balance(raceCustomer))?.balance)).toBe('0.00');

    const saleWithReceiptRace = await create(draftSale({ customerId: raceCustomer }));
    const paymentId = randomUUID();
    const [cancel, receipt] = await Promise.all([
      callVoid(saleWithReceiptRace, { reversalId: randomUUID(), reason: 'Cashier receipt race' }),
      postReceipt(request('/api/payments/customer', { paymentId, customerId: raceCustomer, divisionId: shop, amount: '300', method: 'bank_transfer' }))
    ]);
    expect(receipt.status, JSON.stringify(await receipt.clone().json())).toBe(201);
    const applied = await db.collection('payment_allocations').countDocuments({ paymentId, saleId: saleWithReceiptRace });
    if (cancel.status === 201) {
      expect(applied).toBe(0);
      expect(String((await balance(raceCustomer))?.balance)).toBe('0.00');
      expect(String((await balance(raceCustomer))?.advance)).toBe('300.00');
    } else {
      expect(cancel.status).toBe(409);
      expect(applied).toBe(1);
      expect(String((await balance(raceCustomer))?.balance)).toBe('900.00');
      expect((await sale(saleWithReceiptRace))?.reversal).toBeUndefined();
    }
  }, 30_000);


  it('refunds a cashier’s closed-drawer cash bill through the manager’s current authorized drawer only', async () => {
    await db.collection('stock_balances').updateOne({ productId, locationId: shop }, { $set: { onHand: d('10'), stockValue: d('7000'), weightedAverageCost: d('700') } });
    const oldDrawer = randomUUID(), cashier = { id: randomUUID(), role: 'cashier' }, cashierDevice = randomUUID();
    await db.collection<{ _id: string; userId: string; active: boolean }>('sync_devices').insertOne({ _id: cashierDevice, userId: cashier.id, active: true });
    await db.collection('cash_sessions').insertOne({ id: oldDrawer, cashierUserId: cashier.id, deviceId: cashierDevice, divisionId: shop, locationId: shop, status: 'open', openingCash: d('0'), cashSales: d('0'), cashRefunds: d('0') });
    const draft = draftSale({ cashSessionId: oldDrawer, payments: [{ method: 'cash', amount: '1200.00' }] });
    const transaction = client.startSession();
    try {
      await transaction.withTransaction(() => createSaleInTransaction(db, transaction, { ...cashier, deviceId: cashierDevice }, saleSchema.parse(draft)));
    } finally { await transaction.endSession(); }
    await db.collection('cash_sessions').updateOne({ id: oldDrawer }, { $set: { status: 'closed', closedAt: new Date() } });
    const unchanged = await db.collection('cash_sessions').findOne({ id: oldDrawer });
    const args = { reversalId: randomUUID(), reason: 'Refund paid from manager till', cashSessionId: drawerId };
    expect((await callVoid(draft.saleId, args, true)).status).toBe(409);
    expect(await db.collection('cash_sessions').findOne({ id: oldDrawer })).toEqual(unchanged);
    await db.collection('cash_sessions').updateOne({ id: drawerId }, { $inc: { openingCash: d('1500') } });
    const beforeRefund = Number(String((await drawer())?.cashRefunds));
    expect((await callVoid(draft.saleId, args, true)).status).toBe(201);
    expect((await callVoid(draft.saleId, args, true)).status).toBe(200);
    expect(Number(String((await drawer())?.cashRefunds))).toBe(beforeRefund + 1200);
    expect(await db.collection('cash_sessions').findOne({ id: oldDrawer })).toEqual(unchanged);
    expect(await db.collection('sale_reversals').findOne({ saleId: draft.saleId })).toMatchObject({ originalCashSessionId: oldDrawer, cashSessionId: drawerId });
  }, 30_000);

  it('restores internal advance and receivable exactly once with a matching journal and statement', async () => {
    const customerId = await makeCustomer();
    const funded = await postReceipt(request('/api/payments/customer', { paymentId: randomUUID(), customerId, divisionId: shop, amount: '900', method: 'bank_transfer' }));
    expect(funded.status).toBe(201);
    const original = await create(draftSale({ customerId, payments: [{ method: 'customer_advance', amount: '500' }] }));
    expect(Number(String((await balance(customerId))?.advance))).toBe(400);
    expect(Number(String((await balance(customerId))?.balance))).toBe(700);
    expect((await readCustomerStatement(db, customerId)).statement.closingBalance).toBe('300.00');
    const payload = { reversalId: randomUUID(), reason: 'Restore advance after cancellation' };
    expect((await callVoid(original, payload)).status).toBe(201);
    expect((await callVoid(original, payload)).status).toBe(200);
    expect(Number(String((await balance(customerId))?.advance))).toBe(900);
    expect(Number(String((await balance(customerId))?.balance))).toBe(0);
    const statement = await readCustomerStatement(db, customerId);
    expect(statement.statement.closingBalance).toBe('-900.00');
    const inverse = await db.collection('journal_entries').findOne({ transactionId: payload.reversalId });
    expect(inverse?.lines.some((line: { accountId: string; credit: Decimal128 }) => line.accountId === 'account-2100' && Number(String(line.credit)) === 500)).toBe(true);
  }, 30_000);

  it('does not double count earlier customer-credit returns or create a phantom advance', async () => {
    const customerId = await makeCustomer();
    const bill = await create(draftSale({ customerId, items: [{ productId, quantity: '3' }] }));
    for (const qty of ['2', '1']) {
      const returned = await postReturn(request('/api/sales/' + bill + '/returns', { returnId: randomUUID(), saleId: bill, divisionId: shop, lines: [{ lineIndex: 0, quantity: qty, restock: true }], refundMethod: 'customer_credit', reason: 'Customer returned item' }), { params: Promise.resolve({ saleId: bill }) });
      expect(returned.status, JSON.stringify(await returned.clone().json())).toBe(201);
    }
    expect(Number(String((await balance(customerId))?.balance))).toBe(0);
    expect(Number(String((await balance(customerId))?.advance))).toBe(0);
    expect(await db.collection('payment_allocations').countDocuments({ saleId: bill, sourceType: 'sale-return-credit' })).toBe(2);
  }, 30_000);

  it('restores the advance before applying it to a replacement bill atomically', async () => {
    const customerId = await makeCustomer();
    const funded = await postReceipt(request('/api/payments/customer', { paymentId: randomUUID(), customerId, divisionId: shop, amount: '1200', method: 'bank_transfer' }));
    expect(funded.status).toBe(201);
    const payments = [{ method: 'customer_advance', amount: '1200.00' }];
    const original = await create(draftSale({ customerId, payments }));
    const adjustment = { reversalId: randomUUID(), reason: 'Apply discount to advance invoice', expectedTotal: '1100.00', sale: draftSale({ customerId, payments: [{ method: 'customer_advance', amount: '1100.00' }], invoiceDiscountSelection: { mode: 'amount', value: '100.00' }, originMode: 'online' }) };
    expect(Number(String((await balance(customerId))?.advance))).toBe(0);
    const wrong = await postAdjust(request('/api/sales/' + original + '/adjust', { ...adjustment, expectedTotal: '1201.00' }), { params: Promise.resolve({ saleId: original }) });
    expect(wrong.status).toBe(409);
    expect((await sale(original))?.reversal).toBeUndefined();
    const tooMuchAdvance = await postAdjust(request('/api/sales/' + original + '/adjust', { ...adjustment, sale: { ...adjustment.sale, payments } }), { params: Promise.resolve({ saleId: original }) });
    expect(tooMuchAdvance.status).toBe(409);
    expect((await tooMuchAdvance.json()).error).toContain('Reduce the non-cash payment');
    expect((await sale(original))?.reversal).toBeUndefined();
    const valid = await postAdjust(request('/api/sales/' + original + '/adjust', adjustment), { params: Promise.resolve({ saleId: original }) });
    expect(valid.status, JSON.stringify(await valid.clone().json())).toBe(201);
    expect(Number(String((await balance(customerId))?.advance))).toBe(100);
    expect((await sale(original))?.reversal).toMatchObject({ replacementSaleId: adjustment.sale.saleId });
    expect((await readCustomerStatement(db, customerId)).statement.closingBalance).toBe('-100.00');
  }, 30_000);

  it('rolls back the reversal if a replacement cannot post, and commits both together on success', async () => {
    const customerId = await makeCustomer();
    const original = await create(draftSale({ customerId }));
    const oldStock = await stock();
    const reversalId = randomUUID(), replacementSaleId = randomUUID();
    const input = { saleId: original, reversalId, replacementSaleId, reason: 'Correct fixture', kind: 'adjust' as const };
    const session = client.startSession();
    try {
      await expect(session.withTransaction(async () => {
        await reverseShopSaleInTransaction(db, session, replacementActor, input);
        await createSaleInTransaction(db, session, replacementActor, saleSchema.parse({ ...draftSale({ customerId }), saleId: replacementSaleId, items: [{ productId, quantity: '1000' }] }));
      })).rejects.toThrow('INSUFFICIENT_STOCK');
      expect((await sale(original))?.reversal).toBeUndefined();
      expect(await db.collection('sale_reversals').countDocuments({ saleId: original })).toBe(0);
      expect(await db.collection('journal_entries').countDocuments({ transactionId: reversalId })).toBe(0);
      expect(await stock()).toEqual(oldStock);
      expect(String((await balance(customerId))?.balance)).toBe('1200.00');
      const rebilled = await session.withTransaction(async () => {
        const reversed = await reverseShopSaleInTransaction(db, session, replacementActor, input);
        return { reversed, replacement: await createSaleInTransaction(db, session, replacementActor, saleSchema.parse({ ...draftSale({ customerId }), saleId: replacementSaleId })) };
      });
      expect(rebilled.reversed).toMatchObject({ kind: 'adjust', replacementSaleId, duplicate: false });
      expect((await sale(original))?.reversal).toMatchObject({ replacementSaleId });
      expect((await sale(replacementSaleId))?.void).toBeUndefined();
      expect(String((await balance(customerId))?.balance)).toBe('1200.00');
      expect(Number(String((await stock())?.onHand))).toBe(Number(String(oldStock?.onHand)));
    } finally { await session.endSession(); }
  }, 30_000);
  it('checks the net cash refund for a discounted replacement and atomically blocks an unaffordable refund', async () => {
    await db.collection('stock_balances').updateOne({ productId, locationId: shop }, { $set: { onHand: d('10'), stockValue: d('7000'), weightedAverageCost: d('700') } });
    const original = await create(draftSale({ cashSessionId: drawerId, payments: [{ method: 'cash', amount: '1200.00' }] }), true);
    // Prior drawer movements leave only LKR 100, less than the original LKR 1,200.
    await db.collection('cash_sessions').updateOne({ id: drawerId }, { $set: { openingCash: d('100'), cashSales: d('1200'), cashRefunds: d('1200'), cashOut: d('0') } });
    const before = await drawer();
    const replace = (discount: string, expectedTotal: string) => ({
      reversalId: randomUUID(), reason: 'Apply agreed discount', expectedTotal,
      sale: draftSale({ cashSessionId: drawerId, originMode: 'online', payments: [{ method: 'cash', amount: '1200.00' }], invoiceDiscountSelection: { mode: 'amount', value: discount } })
    });
    const post = (body: ReturnType<typeof replace>) => postAdjust(request('/api/sales/' + original + '/adjust', body, true), { params: Promise.resolve({ saleId: original }) });
    const tooLarge = replace('120.00', '1080.00');
    expect((await post(tooLarge)).status).toBe(409);
    expect((await sale(original))?.reversal).toBeUndefined();
    expect(await sale(tooLarge.sale.saleId)).toBeNull();
    expect(await drawer()).toEqual(before);
    const valid = replace('75.00', '1125.00');
    const posted = await post(valid);
    expect(posted.status, JSON.stringify(await posted.clone().json())).toBe(201);
    expect((await posted.json()).sale).toMatchObject({ totalAmount: '1125.00', dueAmount: '0.00', changeAmount: '75.00' });
    expect(String((await sale(original))?.totalAmount)).toBe('1200.00');
    expect((await sale(original))?.reversal).toMatchObject({ kind: 'adjust', replacementSaleId: valid.sale.saleId });
    expect(String((await drawer())?.cashSales)).toBe('2325.00');
    expect(String((await drawer())?.cashRefunds)).toBe('2400.00');
    expect((await post(valid)).status).toBe(200);
    expect(String((await drawer())?.cashRefunds)).toBe('2400.00');
  }, 30_000);

});
