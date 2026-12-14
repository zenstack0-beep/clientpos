import { randomUUID } from 'node:crypto';
import { Decimal128, MongoClient } from 'mongodb';
import { expect, it, vi } from 'vitest';
import { getAuthenticatedUser } from '@/lib/auth/current-user';
import { POST as postAdjustment } from '@/app/api/inventory/adjustments/route';
import { POST as postPurchase } from '@/app/api/purchases/route';
import { POST as paySupplier } from '@/app/api/payments/supplier/route';
import { POST as postSync } from '@/app/api/sync/push/route';
import { registerSyncDevice } from '@/modules/synchronization/devices';

vi.mock('@/lib/auth/current-user', () => ({ getAuthenticatedUser: vi.fn() }));

// Never use the application's configured database for write tests.
const uri = 'mongodb://127.0.0.1:29161/?replicaSet=bwaqa1211';
const decimal128 = (s: string) => Decimal128.fromString(s);
const common = { divisionId: 'aquarium-shop', originMode: 'online', notes: '' } as const;
const shop = 'aquarium-shop', warehouse = 'main-warehouse';
function request(path: string, body: unknown) {
  return new Request('https://blue-water.example.test'+path, {
    method: 'POST', headers: { Origin: 'https://blue-water.example.test', 'Content-Type': 'application/json' }, body: JSON.stringify(body)
  });
}

it.runIf(process.env.RUN_BLUE_WATER_LOOPBACK_STOCK_QA === '1')('posts BW-01 and BW-02 through the stock and purchase routes on a clean local cluster', async () => {
  const client = new MongoClient(uri, { serverSelectionTimeoutMS: 4000 });
  const database = client.db('blue_water_qa_stock_'+randomUUID().replaceAll('-', ''));
  const owner = { id: randomUUID(), name: 'Stock QA', username: 'stock-qa', role: 'owner', active: true, sessionVersion: 1 };
  const piece = randomUUID(), kilogram = randomUUID(), free = randomUUID(), supplier = randomUUID(), adjustmentId = randomUUID();
  await client.connect();
  try {
    vi.mocked(getAuthenticatedUser).mockResolvedValue({ user: owner, database });
    await database.collection('divisions').insertOne({ id: shop, active: true });
    await database.collection('inventory_locations').insertMany([
      { id: shop, name: 'Aquarium Shop', active: true, divisionIds: [shop] },
      { id: warehouse, name: 'Main Warehouse', active: true, divisionIds: [shop] }
    ]);
    await database.collection<{ _id: string }>('catalog_config').insertOne({
      _id: 'main', units: [{ id: 'piece', precision: 0 }, { id: 'kilogram', precision: 3 }]
    } as { _id: string });
    await database.collection('products').insertMany([
      { id: piece, name: 'Piece', sku: 'PCE-QA', active: true, trackStock: true, unitId: 'piece', cost: decimal128('250.00'), retailPrice: decimal128('750.00') },
      { id: kilogram, name: 'Kilogram', sku: 'KG-QA', active: true, trackStock: true, unitId: 'kilogram', cost: decimal128('1000.00') },
      { id: free, name: 'Free unit', sku: 'FREE-QA', active: true, trackStock: true, unitId: 'piece', cost: decimal128('0.00') }
    ]);
    await database.collection('suppliers').insertOne({ id: supplier, name: 'QA Supplier', active: true });
    await database.collection('chart_of_accounts').insertMany(['1200', '2000', '1010'].map(code => ({ id: 'account-'+code, code, active: true })));

    const adjustmentPath = '/api/inventory/adjustments';
    const adjustment = { ...common, locationId: shop, productId: piece, adjustmentId, quantityDelta: '10', unitCost: '250.00', reason: 'stocktake' };
    const adjusted = await postAdjustment(request(adjustmentPath, adjustment));
    expect(adjusted.status, await adjusted.clone().text()).toBe(201);
    expect((await adjusted.json()).adjustment).toMatchObject({ adjustmentId, quantityDelta: '10', totalCost: '2500.00', duplicate: false });
    const retry = await postAdjustment(request(adjustmentPath, adjustment));
    expect(retry.status).toBe(200);
    expect((await retry.json()).adjustment.duplicate).toBe(true);
    expect(await database.collection('chart_of_accounts').countDocuments({ id: 'account-4200' })).toBe(1);

    const purchasePath = '/api/purchases';
    const paidId = randomUUID();
    const unpaid = { ...common, supplierId: supplier, supplierInvoiceNumber: 'QA-UNPAID', locationId: shop, purchaseId: randomUUID(),
      freightCost: '', otherLandedCost: '', invoiceDiscount: '', items: [{ productId: piece, quantity: '10', unitCost: '250' }], payments: [] };
    const paid = { ...unpaid, supplierInvoiceNumber: 'QA-PAID', locationId: warehouse, purchaseId: paidId,
      items: [{ productId: kilogram, quantity: '.5', unitCost: '1000' }], payments: [{ method: 'bank_transfer', amount: '500' }] };
    for (const [record, amount, due] of [[unpaid,'2500.00','2500.00'],[paid,'500.00','0.00']] as const) {
      const received = await postPurchase(request(purchasePath, record));
      expect(received.status, await received.clone().text()).toBe(201);
      expect((await received.json()).purchase).toMatchObject({ totalAmount: amount, dueAmount: due, duplicate: false });
      const repeated = await postPurchase(request(purchasePath, record));
      expect(repeated.status).toBe(200);
      expect((await repeated.json()).purchase.duplicate).toBe(true);
    }
    const deviceId = randomUUID();
    await registerSyncDevice(database, { deviceId, userId: owner.id, label: 'Local QA' });
    const commonOperation = { createdByUserId: owner.id, schemaVersion: 1, divisionId: shop };
    const operations = [
      { ...commonOperation, operationId: adjustmentId, kind: 'inventory.adjust', payload: { recordId: adjustmentId, record: adjustment } },
      { ...commonOperation, operationId: paidId, kind: 'purchase.create', payload: { recordId: paidId, record: paid } }
    ];
    const unauthorized = await postSync(request('/api/sync/push', { deviceId: randomUUID(), operations }));
    expect(unauthorized.status).toBe(403);
    for (let attempt = 0; attempt < 2; attempt++) {
      const sync = await postSync(request('/api/sync/push', { deviceId, operations }));
      expect(sync.status, await sync.clone().text()).toBe(200);
      expect((await sync.json()).results).toEqual([
        expect.objectContaining({ status: 'acked', resultId: adjustmentId }),
        expect.objectContaining({ status: 'acked', resultId: paidId })
      ]);
    }
    const balance = database.collection<{ productId: string; locationId: string; onHand: Decimal128; weightedAverageCost: Decimal128 }>('stock_balances');
    const pieceBalance = await balance.findOne({ productId: piece, locationId: shop });
    const kgBalance = await balance.findOne({ productId: kilogram, locationId: warehouse });
    expect(String(pieceBalance?.onHand)).toBe('20.000');
    expect(String(pieceBalance?.weightedAverageCost)).toBe('250.00000000');
    expect(String(kgBalance?.onHand)).toBe('0.500');
    expect(String(kgBalance?.weightedAverageCost)).toBe('1000.00000000');
    const zeroAdjustmentId = randomUUID();
    const zero = await postAdjustment(request(adjustmentPath, { ...adjustment, adjustmentId: zeroAdjustmentId, productId: free, unitCost: '0.00' }));
    expect(zero.status, await zero.clone().text()).toBe(201);
    expect((await zero.json()).adjustment.totalCost).toBe('0.00');
    expect(String((await balance.findOne({ productId: free, locationId: shop }))?.onHand)).toBe('10.000');
    expect(await database.collection('journal_entries').countDocuments({ transactionId: zeroAdjustmentId })).toBe(0);
    expect(await database.collection('inventory_movements').countDocuments()).toBe(4);
    expect(await database.collection('journal_entries').countDocuments()).toBe(3);
    expect(String((await database.collection('supplier_balances').findOne({ supplierId: supplier }))?.balance)).toBe('2500.00');
    expect((await database.collection('journal_entries').findOne({ transactionId: paidId }))?.lines).toEqual(expect.arrayContaining([
      expect.objectContaining({ accountId: 'account-1010', credit: decimal128('500.00') })
    ]));
    const voidedId = randomUUID();
    await database.collection('purchases').insertOne({ id: voidedId, supplierId: supplier, divisionId: shop, status: 'void',
      void: true, occurredAt: new Date('2020-01-01T00:00:00Z'), dueAmount: decimal128('2500.00') });
    const paymentId = randomUUID();
    const paidSupplier = await paySupplier(request('/api/payments/supplier', { paymentId, supplierId: supplier, divisionId: shop,
      amount: '400.00', method: 'bank_transfer', applyToOpenPurchasesOnly: true }));
    expect(paidSupplier.status, await paidSupplier.clone().text()).toBe(201);
    expect(await database.collection('supplier_payment_allocations').find({ paymentId }).toArray()).toEqual([
      expect.objectContaining({ purchaseId: unpaid.purchaseId, amount: decimal128('400.00') })
    ]);
    expect(String((await database.collection('supplier_balances').findOne({ supplierId: supplier }))?.balance)).toBe('2100.00');
  } finally {
    await database.dropDatabase();
    await client.close();
    vi.resetAllMocks();
  }
}, 20_000);
