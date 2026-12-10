import { describe, expect, it } from 'vitest';
import { Decimal128, type ClientSession, type Db } from 'mongodb';
import { productUpdateCommandSchema } from '@/lib/validation/product';
import { syncPushSchema } from '@/lib/validation/sync';
import { projectionTargets } from '@/lib/offline/database';
import { updateProductInTransaction } from '@/modules/catalog/products';

function memoryDatabase() {
  const state: Record<string, Array<Record<string, unknown>>> = {
    products: [{ id: 'product-1', name: 'Flake food', sku: 'FOOD-1', skuNormalized: 'food-1', barcode: '955001', description: '', category: 'Food', type: 'food', unitId: 'pack', cost: Decimal128.fromString('10.00'), retailPrice: Decimal128.fromString('15.00'), wholesalePrice: Decimal128.fromString('12.00'), minimumStock: Decimal128.fromString('2'), trackStock: true, active: true, revision: 1, updatedAt: new Date() }],
    catalog_config: [{ _id: 'main', categories: ['Food', 'Equipment'], units: [{ id: 'pack', precision: 2 }] }],
    product_events: [], product_price_history: []
  };
  const database = {
    collection(name: string) {
      return {
        async findOne(filter: Record<string, unknown>) {
          return state[name].find(row => Object.entries(filter).every(([key, value]) => row[key] === value)) || null;
        },
        async insertOne(document: Record<string, unknown>) { state[name].push({ ...document }); return { insertedId: document.id }; },
        async updateOne(filter: Record<string, unknown>, update: Record<string, Record<string, unknown>>) {
          const row = state[name].find(item => Object.entries(filter).every(([key, value]) => item[key] === value));
          if (!row) return { matchedCount: 0 };
          Object.assign(row, update.$set || {});
          for (const key of Object.keys(update.$unset || {})) delete row[key];
          for (const [key, value] of Object.entries(update.$inc || {})) row[key] = Number(row[key] || 0) + Number(value);
          return { matchedCount: 1 };
        }
      };
    }
  } as unknown as Db;
  return { database, state };
}

const command = (changes: Record<string, unknown>, expectedRevision = 1) => productUpdateCommandSchema.parse({
  eventId: '7f81c74d-704f-4d16-9ce9-5446f8789de2', expectedRevision, changes
});

describe('product maintenance', () => {
  it('updates metadata and price atomically, records history, and safely replays the same event', async () => {
    const { database, state } = memoryDatabase();
    const input = command({ name: 'Premium flake food', retailPrice: '20.00', wholesalePrice: '', active: false });
    const first = await updateProductInTransaction(database, {} as ClientSession, { id: 'owner-1', name: 'Owner' }, 'product-1', input);
    expect(first.product.revision).toBe(2);
    expect(first.product.name).toBe('Premium flake food');
    expect(first.product.active).toBe(false);
    expect(first.product.cost.toString()).toBe('10.00');
    expect(first.product.unitId).toBe('pack');
    expect(first.product.trackStock).toBe(true);
    expect(state.product_price_history).toHaveLength(1);
    expect(state.product_events).toHaveLength(1);

    const retry = await updateProductInTransaction(database, {} as ClientSession, { id: 'owner-1', name: 'Owner' }, 'product-1', input);
    expect(retry.duplicate).toBe(true);
    expect(state.product_price_history).toHaveLength(1);
    expect(state.product_events).toHaveLength(1);
  });

  it('rejects stale edits and prices below latest purchase cost', async () => {
    const { database, state } = memoryDatabase();
    await expect(updateProductInTransaction(database, {} as ClientSession, { id: 'owner-1', name: 'Owner' }, 'product-1', command({ name: 'Stale name' }, 2))).rejects.toThrow('PRODUCT_REVISION_CONFLICT');
    await expect(updateProductInTransaction(database, {} as ClientSession, { id: 'owner-1', name: 'Owner' }, 'product-1', command({ retailPrice: '9.99' }))).rejects.toThrow('PRODUCT_PRICE_BELOW_COST');
    expect(state.products[0].revision).toBe(1);
    expect(state.product_price_history).toHaveLength(0);
  });

  it('requires an edit and rejects unit cost, unit and stock-tracking fields', () => {
    expect(productUpdateCommandSchema.safeParse({ eventId: '7f81c74d-704f-4d16-9ce9-5446f8789de2', expectedRevision: 1, changes: {} }).success).toBe(false);
    expect(productUpdateCommandSchema.safeParse({ eventId: '7f81c74d-704f-4d16-9ce9-5446f8789de2', expectedRevision: 1, changes: { cost: '1.00' } }).success).toBe(false);
    expect(productUpdateCommandSchema.safeParse({ eventId: '7f81c74d-704f-4d16-9ce9-5446f8789de2', expectedRevision: 1, changes: { unitId: 'other' } }).success).toBe(false);
    expect(productUpdateCommandSchema.safeParse({ eventId: '7f81c74d-704f-4d16-9ce9-5446f8789de2', expectedRevision: 1, changes: { trackStock: false } }).success).toBe(false);
  });

  it('accepts a revisioned product edit in sync and protects its local projection from replacement', () => {
    const operationId = '7f81c74d-704f-4d16-9ce9-5446f8789de2';
    const parsed = syncPushSchema.safeParse({
      deviceId: '6a2a9bcd-2ce6-45a4-b894-18b19c6b6ab9',
      operations: [{ operationId, createdByUserId: '0b17f8b2-e492-4938-95cf-09e3ea9998b5', schemaVersion: 1, kind: 'product.update', divisionId: 'aquarium-shop', payload: { recordId: 'product-1', record: { eventId: operationId, expectedRevision: 1, changes: { active: false } } } }]
    });
    expect(parsed.success).toBe(true);
    expect(projectionTargets('product.update', { recordId: 'product-1' })).toEqual([{ collection: 'products', id: 'product-1' }]);
  });
});
