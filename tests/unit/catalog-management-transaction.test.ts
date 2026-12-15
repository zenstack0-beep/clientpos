import { randomUUID } from 'node:crypto';
import { MongoClient } from 'mongodb';
import { expect, it } from 'vitest';
import { isActiveProductType } from '@/lib/catalog/product-types';
import { productSkuKey } from '@/lib/catalog/product-codes';
import { isAllowedProductBrand } from '@/lib/catalog/product-brands';
import { catalogCategoryCommandSchema } from '@/lib/validation/product';
import { updateCatalogCategoryInTransaction } from '@/modules/catalog/categories';

const port = Number(process.env.BW_CATALOG_TEST_MONGO_PORT || 0);
it.runIf(port > 0)('persists taxonomy changes and preserves product assignments in MongoDB transactions', async () => {
  const client = await MongoClient.connect('mongodb://127.0.0.1:' + port + '/?replicaSet=bwcatalog', { serverSelectionTimeoutMS: 5000 });
  const db = client.db('bw_catalog_test_' + randomUUID().replaceAll('-', ''));
  try {
    await db.collection('catalog_config_events').createIndex({ id: 1 }, { unique: true });
    await db.collection<{ _id: string; categories: string[]; revision: number }>('catalog_config').insertOne({ _id: 'main', categories: ['Feed'], revision: 1 });
    const products = db.collection('products');
    await products.createIndex({ skuNormalized: 1 }, { unique: true });
    await products.insertMany([
      { id: 'test-product', type: 'food', category: 'Feed', brand: 'Legacy Brand', revision: 1, sku: '', skuNormalized: productSkuKey('', 'test-product') },
      { id: 'second', category: 'Other', sku: '', skuNormalized: productSkuKey('', 'second') },
      { id: 'third', sku: 'BW-100', skuNormalized: productSkuKey('BW-100', 'third') }
    ]);
    await expect(products.insertOne({ id: 'duplicate', sku: 'bw-100', skuNormalized: productSkuKey('bw-100', 'duplicate') })).rejects.toMatchObject({ code: 11000 });
    const actor = { id: 'test-owner', name: 'QA' };
    const update = (input: Record<string, unknown>) => client.withSession(session => session.withTransaction(() =>
      updateCatalogCategoryInTransaction(db, session, actor, catalogCategoryCommandSchema.parse({ eventId: randomUUID(), ...input }))));
    await update({ action: 'rename', category: 'Feed', label: 'Fish feed', expectedRevision: 1 });
    expect(await db.collection('products').findOne({ id: 'test-product' })).toMatchObject({ category: 'Fish feed', type: 'food', revision: 2 });
    await update({ kind: 'type', action: 'create', category: 'custom-feed', label: 'Custom feed', expectedRevision: 2 });
    const removed = await update({ kind: 'type', action: 'deactivate', category: 'food', expectedRevision: 3 });
    expect(isActiveProductType('food', removed.config)).toBe(false);
    expect(isActiveProductType('custom-feed', removed.config)).toBe(true);
    expect(await db.collection('products').findOne({ id: 'test-product' })).toMatchObject({ category: 'Fish feed', type: 'food', revision: 2 });
    await update({ kind: 'brand', action: 'create', category: 'custom-test', label: 'Test Brand', expectedRevision: 4 });
    await update({ kind: 'brand', action: 'rename', category: 'Legacy Brand', label: 'Renamed Brand', expectedRevision: 5 });
    const disabled = await update({ kind: 'brand', action: 'deactivate', category: 'Legacy Brand', expectedRevision: 6 });
    expect(isAllowedProductBrand('Renamed Brand', disabled.config)).toBe(false);
    expect(isAllowedProductBrand('Test Brand', disabled.config)).toBe(true);
    expect(await products.findOne({ id: 'test-product' })).toMatchObject({ brand: 'Renamed Brand', sku: '' });
    const restored = await update({ kind: 'brand', action: 'activate', category: 'Legacy Brand', expectedRevision: 7 });
    expect(isAllowedProductBrand('Renamed Brand', restored.config)).toBe(true);
    expect(await db.collection('catalog_config_events').countDocuments()).toBe(7);
  } finally {
    await db.dropDatabase().finally(() => client.close());
  }
}, 20000);
