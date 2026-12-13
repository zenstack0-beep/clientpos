import { randomUUID } from 'node:crypto';
import { MongoClient } from 'mongodb';
import { describe, expect, it } from 'vitest';
import { seedInitialBusiness } from '@/migrations/0001-initial-business';
import { receivePurchaseInTransaction } from '@/modules/purchasing/receive';
import { transferStockInTransaction } from '@/modules/inventory/transfer';
import { createPurchaseReturnInTransaction } from '@/modules/purchasing/returns';
import { purchaseReturnSchema } from '@/lib/validation/purchase-return';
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
});
