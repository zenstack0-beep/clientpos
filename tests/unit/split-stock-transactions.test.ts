import { randomUUID } from 'node:crypto';
import { Decimal128, MongoClient } from 'mongodb';
import { describe, expect, it } from 'vitest';
import { seedInitialBusiness } from '@/migrations/0001-initial-business';
import { receivePurchaseInTransaction } from '@/modules/purchasing/receive';
import { transferStockInTransaction } from '@/modules/inventory/transfer';
import { createPurchaseReturnInTransaction } from '@/modules/purchasing/returns';
import { purchaseReturnSchema } from '@/lib/validation/purchase-return';
import { readStockCosts } from '@/modules/expenses/stock-costs';
import { purchaseSchema } from '@/lib/validation/purchase';

const uri = process.env.BW_INVENTORY_TEST_MONGO;
describe.skipIf(!uri)('split receiving and internal transfers', () => {
  it('posts one invoice, splits receipt, moves stock across divisions and rejects over-allocation or insufficient stock', async () => {
    const c = new MongoClient(uri!);
    const db = c.db('bw_inventory_test_' + randomUUID().replaceAll('-', ''));
    const session = c.startSession();
    try {
      await c.connect();
      for (const collection of ['divisions','inventory_locations','chart_of_accounts','catalog_config','roles','business_config','suppliers','products','purchases','stock_balances','inventory_movements','inventory_transfers','document_counters','supplier_balances','journal_entries']) await db.createCollection(collection);
      await session.withTransaction(async () => seedInitialBusiness(db, session, 'Blue Water QA', new Date()));
      const productId = randomUUID(), supplierId = randomUUID();
      await db.collection('products').insertOne({ id: productId, active: true, trackStock: true, unitId: 'piece', name: 'Fixture food', sku: 'FIXTURE' });
      await db.collection('suppliers').insertOne({ id: supplierId, name: 'QA Supplier', active: true });
      const actor = { id: randomUUID(), role: 'owner' };
      const draft = purchaseSchema.parse({ purchaseId: randomUUID(), supplierId, supplierInvoiceNumber: 'QA-01', divisionId: 'aquarium-shop', locationId: 'main-warehouse', items: [{ productId, quantity: '100', unitCost: '5', allocations: [{locationId:'aquarium-shop',quantity:'30'},{locationId:'fish-farm',quantity:'20'}] }] });
      const receive = () => session.withTransaction(() => receivePurchaseInTransaction(db, session, actor, draft));
      expect((await receive()).duplicate).toBe(false);
      expect((await receive()).duplicate).toBe(true);
      const balances = async () => Object.fromEntries((await db.collection('stock_balances').find({ productId }).toArray()).map(row => [row.locationId, Number(row.onHand.toString())]));
      expect(await balances()).toEqual({ 'main-warehouse':50, 'aquarium-shop':30, 'fish-farm':20 });
      const transfer = (sourceLocationId: string, destinationLocationId: string, divisionId: string, destinationDivisionId: string, quantity: string) => session.withTransaction(() => transferStockInTransaction(db, session, actor, { transferId: randomUUID(), originMode:'online', notes:'', sourceLocationId,destinationLocationId,divisionId,destinationDivisionId,quantity,productId }));
      await transfer('main-warehouse','aquarium-shop','aquarium-shop','aquarium-shop','10');
      await transfer('aquarium-shop','fish-farm','aquarium-shop','fish-farm','7');
      await transfer('aquarium-shop','aquarium-service','aquarium-shop','aquarium-service','6');
      await expect(transfer('aquarium-shop','fish-farm','aquarium-shop','fish-farm','99')).rejects.toThrow('INSUFFICIENT_STOCK');
      await expect(transfer('aquarium-shop','fish-farm','aquarium-shop','aquarium-shop','1')).rejects.toThrow('LOCATION_UNAVAILABLE');
      const bad = purchaseSchema.parse({ ...draft, purchaseId: randomUUID(), supplierInvoiceNumber: 'QA-02', items:[{productId,quantity:'1',unitCost:'5',allocations:[{locationId:'fish-farm',quantity:'2'}]}] });
      await expect(session.withTransaction(() => receivePurchaseInTransaction(db, session, actor, bad))).rejects.toThrow('INVALID_PURCHASE_ALLOCATION');
      expect(await balances()).toEqual({ 'main-warehouse':40, 'aquarium-shop':27, 'fish-farm':27, 'aquarium-service':6 });
      expect(await db.collection('purchases').countDocuments()).toBe(1);
      expect((await db.collection('stock_balances').find({productId}).toArray()).reduce((sum,row)=>sum+Number(row.stockValue.toString()),0)).toBe(500);
      const movements = await db.collection('inventory_movements').find({locationId:'aquarium-service',kind:'transfer-in'}).toArray();
      expect(movements.map(row=>row.divisionId)).toEqual(['aquarium-service']);
      await transfer('main-warehouse','aquarium-shop','aquarium-shop','aquarium-shop','40');
      const returned = purchaseReturnSchema.parse({ returnId: randomUUID(), purchaseId: draft.purchaseId, divisionId: draft.divisionId, refundMethod: 'supplier_credit', reason: 'Local QA return', lines: [{lineIndex:0,quantity:'1'}] });
      const postReturn = () => session.withTransaction(() => createPurchaseReturnInTransaction(db, session, actor, returned));
      await expect(postReturn()).rejects.toThrow('PURCHASE_RETURN_STOCK_UNAVAILABLE');
      expect(await balances()).toEqual({ 'main-warehouse':0, 'aquarium-shop':67, 'fish-farm':27, 'aquarium-service':6 });
      expect(await db.collection('purchase_returns').countDocuments()).toBe(0);
      await transfer('aquarium-shop','main-warehouse','aquarium-shop','aquarium-shop','1');
      expect((await postReturn()).duplicate).toBe(false);
      expect((await postReturn()).duplicate).toBe(true);
      expect(await db.collection('purchase_returns').countDocuments()).toBe(1);
      expect(await balances()).toEqual({ 'main-warehouse':0, 'aquarium-shop':66, 'fish-farm':27, 'aquarium-service':6 });

    } finally { await session.endSession(); await db.dropDatabase(); await c.close(); }
  }, 40000);

  it('uses exact allocated landed cost despite old warehouse stock; shows transfers without marking up or repeating a receipt', async () => {
    if (!uri?.startsWith('mongodb://127.0.0.1:')) throw new Error('Use a disposable loopback replica.');
    const client = new MongoClient(uri);
    const db = client.db('bw_stock_report_qa_' + randomUUID().replaceAll('-', ''));
    const session = client.startSession();
    const productId = randomUUID(), supplierId = randomUUID();
    const actor = { id: randomUUID(), role: 'owner' };
    const warehouse = 'main-warehouse', farm = 'fish-farm', shop = 'aquarium-shop', service = 'aquarium-service';
    const when = '2026-12-17T10:00:00.000Z', filter = { from: '2026-12-17', to: '2026-12-17' };
    try {
      await client.connect();
      await session.withTransaction(() => seedInitialBusiness(db, session, 'QA Costs', new Date()));
      await db.collection('products').insertOne({ id:productId, active:true, trackStock:true, unitId:'piece', name:'Fixture food', sku:'F', price:Decimal128.fromString('99') });
      await db.collection('suppliers').insertOne({ id:supplierId, active:true, name:'QA' });
      await db.collection('stock_balances').insertOne({ _id:(productId + '|' + warehouse) as unknown as import('mongodb').ObjectId,
        productId, locationId:warehouse, onHand:Decimal128.fromString('10'), weightedAverageCost:Decimal128.fromString('2'), stockValue:Decimal128.fromString('20') });
      const purchase = purchaseSchema.parse({ purchaseId:randomUUID(), supplierId, supplierInvoiceNumber:'QA-COST', divisionId:shop, locationId:warehouse, occurredAt:when,
        freightCost:'1', items:[{ productId, quantity:'10', unitCost:'10', allocations:[{ locationId:shop, quantity:'3' },{ locationId:farm, quantity:'2' },{ locationId:service, quantity:'1' }] }] });
      await session.withTransaction(() => receivePurchaseInTransaction(db,session,actor,purchase));
      for (const [locationId,cost] of [[shop,30.3],[farm,20.2],[service,10.1],[warehouse,60.4]] as const) {
        expect(Number((await db.collection('stock_balances').findOne({productId,locationId}))?.stockValue.toString())).toBe(cost);
      }
      const command = { transferId:randomUUID(), originMode:'online' as const, notes:'QA move at cost', sourceLocationId:shop, destinationLocationId:farm, divisionId:shop, destinationDivisionId:farm, quantity:'1', productId, occurredAt:when };
      const send = () => session.withTransaction(() => transferStockInTransaction(db,session,actor,command));
      expect(await send()).toMatchObject({ totalCost:'10.10', duplicate:false });
      expect(await send()).toMatchObject({ totalCost:'10.10', duplicate:true });
      const j = await db.collection('journal_entries').findOne({transactionId:command.transferId});
      expect(j?.lines.map((row:{accountId:string;divisionId:string;locationId:string;debit:Decimal128;credit:Decimal128}) =>
        [row.accountId,row.divisionId,row.locationId,row.debit.toString(),row.credit.toString()]))
        .toEqual([['account-1200',shop,shop,'0.00','10.10'],['account-1200',farm,farm,'10.10','0.00']]);
      expect(await db.collection('journal_entries').countDocuments({transactionId:command.transferId})).toBe(1);
      expect(await db.collection('purchases').countDocuments()).toBe(1);
      expect(await readStockCosts(db,shop,filter)).toMatchObject({count:2,totals:{purchase:'30.30', incoming:'0.00', outgoing:'10.10'}});
      expect(await readStockCosts(db,farm,filter)).toMatchObject({count:2,totals:{purchase:'20.20', incoming:'10.10', outgoing:'0.00'}});
      expect(await readStockCosts(db,service,filter)).toMatchObject({count:1,totals:{purchase:'10.10', incoming:'0.00', outgoing:'0.00'}});
      expect(await readStockCosts(db,warehouse,filter)).toMatchObject({count:1,totals:{purchase:'40.40', incoming:'0.00', outgoing:'0.00'}});
      expect(await readStockCosts(db,farm,{from:'2026-12-18'})).toMatchObject({count:0});
      // Historical receipt transfer without the new explicit marker must still be excluded.
      await db.collection('inventory_transfers').updateMany({purchaseId:purchase.purchaseId},{$unset:{purchaseId:''}});
      expect(await readStockCosts(db,farm,filter)).toMatchObject({count:2,totals:{purchase:'20.20', incoming:'10.10', outgoing:'0.00'}});
      // Older receipts had neither a purchaseId on transfers nor transferIds
      // on allocations. Match the original receipt, not just equal amounts.
      await db.collection('purchases').updateOne({id:purchase.purchaseId},{$unset:{'items.0.allocations.$[].transferId':''}});
      await db.collection('inventory_transfers').insertOne({
        id: randomUUID(), transferNumber: 'QA standalone', productId, productName:'Fixture food', unitId:'piece',
        divisionId:shop, destinationDivisionId:farm, sourceLocationId:warehouse, destinationLocationId:farm,
        quantity:Decimal128.fromString('2'), totalCost:Decimal128.fromString('20.20'), occurredAt:new Date(when),
        notes:'Standalone same-amount transfer', status:'completed', createdByUserId:actor.id, createdAt:new Date(),
      });
      expect(await readStockCosts(db,farm,filter)).toMatchObject({count:3,totals:{purchase:'20.20', incoming:'30.30', outgoing:'0.00'}});
    } finally { await session.endSession(); await db.dropDatabase(); await client.close(); }
  }, 40000);
});
