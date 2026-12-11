import { describe, expect, it } from 'vitest';
import type { ClientSession, Db } from 'mongodb';
import { productSchema } from '@/lib/validation/product';
import { productImportRecordSchema } from '@/lib/validation/product-import';
import { importProductsInTransaction } from '@/modules/catalog/product-import';

const supplierId = 'e18ee09f-dc10-4c32-a782-76c359e10aac';

function memoryDatabase(existingProducts: Array<Record<string, unknown>> = [], activeSupplier = true) {
  const state: Record<string, Array<Record<string, unknown>>> = {
    catalog_config: [{ _id: 'main', categories: ['Fish'], inactiveCategories: [], units: [{ id: 'each', precision: 0 }] }],
    suppliers: [{ id: supplierId, name: 'West Shore', active: activeSupplier }],
    products: existingProducts.map(product => ({ ...product })),
    catalog_import_batches: []
  };
  const database = {
    collection(name: string) {
      return {
        async findOne(filter: Record<string, unknown>) { return state[name].find(row => Object.entries(filter).every(([key, value]) => row[key] === value)) || null; },
        find(filter: Record<string, unknown>) {
          return { async toArray() {
            if (name === 'suppliers') {
              const ids = (filter.id as { $in: string[] }).$in;
              return state.suppliers.filter(row => ids.includes(String(row.id)) && row.active === true);
            }
            const clauses = filter.$or as Array<Record<string, { $in: string[] }>>;
            return state.products.filter(row => clauses.some(clause => Object.entries(clause).some(([key, condition]) => condition.$in.includes(String(row[key] || '')))));
          } };
        },
        async insertMany(documents: Array<Record<string, unknown>>) { state[name].push(...documents); return { insertedCount: documents.length }; },
        async insertOne(document: Record<string, unknown>) { state[name].push({ ...document }); return { insertedId: document._id }; }
      };
    }
  } as unknown as Db;
  return { database, state };
}

function command(changes: Record<string, unknown> = {}) {
  return productImportRecordSchema.parse({
    importId: '7fd0c57b-42ed-43d0-a23b-e610db595f30', sourceFileName: '../products.csv', fileHash: 'b'.repeat(64),
    sourceRowCount: 2, skippedRowCount: 1,
    skippedRows: [{ rowNumber: 4, reasons: ['SKU already exists in the catalogue.'] }],
    rows: [{ rowNumber: 2, recordId: 'a1068c56-d389-47e4-9f73-9d4d4b09054f', record: productSchema.parse({
      name: 'Blue fish', sku: 'F-01', barcode: '123456', category: 'Fish', type: 'live_fish', unitId: 'each',
      supplierId, cost: '2.00', retailPrice: '3.00', minimumStock: '1', trackStock: true, ...changes
    }) }]
  });
}

const actor = { id: 'owner-1', name: 'Owner' };

describe('transactional product CSV import', () => {
  it('creates all products and an immutable import audit record in the same transaction', async () => {
    const { database, state } = memoryDatabase();
    const result = await importProductsInTransaction(database, {} as ClientSession, actor, 'aquarium-shop', command());
    expect(result).toMatchObject({ createdProductCount: 1, skippedRowCount: 1, duplicate: false });
    expect(state.products[0]).toMatchObject({ sku: 'F-01', skuNormalized: 'f-01', supplierName: 'West Shore', active: true, introducedByDivisionId: 'aquarium-shop' });
    expect(state.catalog_import_batches[0]).toMatchObject({ sourceFileName: '_products.csv', sourceRowCount: 2, createdProductCount: 1, skippedRowCount: 1, createdByUserId: actor.id, status: 'completed', createdRows: [{ rowNumber: 2, productId: 'a1068c56-d389-47e4-9f73-9d4d4b09054f' }], skippedRows: [{ rowNumber: 4, reasons: ['SKU already exists in the catalogue.'] }] });
    const replay = await importProductsInTransaction(database, {} as ClientSession, actor, 'aquarium-shop', command());
    expect(replay.duplicate).toBe(true);
    expect(state.products).toHaveLength(1);
    expect(state.catalog_import_batches).toHaveLength(1);
  });

  it('rejects a SKU/barcode collision without inserting any rows or audit record', async () => {
    const { database, state } = memoryDatabase([{ id: 'existing', skuNormalized: 'f-01', barcode: '999999' }]);
    await expect(importProductsInTransaction(database, {} as ClientSession, actor, 'aquarium-shop', command())).rejects.toThrow('PRODUCT_IMPORT_DUPLICATE');
    expect(state.products).toHaveLength(1);
    expect(state.catalog_import_batches).toHaveLength(0);
  });

  it('rechecks current category, unit precision, pricing and supplier configuration at sync time', async () => {
    const inactiveSupplier = memoryDatabase([], false);
    await expect(importProductsInTransaction(inactiveSupplier.database, {} as ClientSession, actor, 'aquarium-shop', command())).rejects.toThrow('INVALID_PRODUCT_SUPPLIER');
    const { database, state } = memoryDatabase();
    await expect(importProductsInTransaction(database, {} as ClientSession, actor, 'aquarium-shop', command({ category: 'Other' }))).rejects.toThrow('INVALID_PRODUCT_CONFIGURATION');
    await expect(importProductsInTransaction(database, {} as ClientSession, actor, 'aquarium-shop', command({ minimumStock: '1.5' }))).rejects.toThrow('INVALID_PRODUCT_CONFIGURATION');
    await expect(importProductsInTransaction(database, {} as ClientSession, actor, 'aquarium-shop', command({ retailPrice: '1.00' }))).rejects.toThrow('INVALID_PRODUCT_PRICING');
    expect(state.products).toHaveLength(0);
    expect(state.catalog_import_batches).toHaveLength(0);
  });
});
