import { describe, expect, it } from 'vitest';
import type { ClientSession, Db } from 'mongodb';
import { isActiveProductType } from '@/lib/catalog/product-types';
import { catalogCategoryCommandSchema } from '@/lib/validation/product';
import { updateCatalogCategoryInTransaction } from '@/modules/catalog/categories';

function memoryDatabase() {
  const state: Record<string, Array<Record<string, unknown>>> = {
    catalog_config: [{ _id: 'main', categories: ['Food', 'Equipment'], inactiveCategories: [], revision: 3 }],
    catalog_config_events: [], products: [{ id: 'product-1', category: 'Food' }]
  };
  const matches = (row: Record<string, unknown>, filter: Record<string, unknown>) => Object.entries(filter).every(([key, value]) => {
    if (value && typeof value === 'object' && '$exists' in value) return (key in row) === Boolean((value as { $exists: boolean }).$exists);
    return row[key] === value;
  });
  const database = {
    collection(name: string) {
      return {
        async findOne(filter: Record<string, unknown>) { return state[name].find(row => matches(row, filter)) || null; },
        async updateOne(filter: Record<string, unknown>, update: { $set?: Record<string, unknown> }) {
          const row = state[name].find(item => matches(item, filter));
          if (!row) return { matchedCount: 0 };
          Object.assign(row, update.$set || {});
          return { matchedCount: 1 };
        },
        async updateMany(filter: Record<string, unknown>, update: { $set?: Record<string, unknown>; $inc?: Record<string, number> }) {
          const rows = state[name].filter(row => matches(row, filter));
          for (const row of rows) {
            Object.assign(row, update.$set || {});
            for (const [field, increment] of Object.entries(update.$inc || {})) row[field] = Number(row[field] || 0) + increment;
          }
          return { matchedCount: rows.length };
        },
        async insertOne(document: Record<string, unknown>) { state[name].push({ ...document }); return { insertedId: document.id }; }
      };
    }
  } as unknown as Db;
  return { database, state };
}

function command(action: 'create' | 'activate' | 'deactivate', category: string, expectedRevision = 3, eventId = 'aabf72cc-924a-4747-852d-915bcd763171') {
  return catalogCategoryCommandSchema.parse({ eventId, expectedRevision, action, category });
}

const actor = { id: 'owner-1', name: 'Owner' };

describe('catalog category management', () => {
  it('adds categories with a revision and immutable audit event, and replays idempotently', async () => {
    const { database, state } = memoryDatabase();
    const input = command('create', 'Water treatments');
    const first = await updateCatalogCategoryInTransaction(database, {} as ClientSession, actor, input);
    expect(first.config.categories).toEqual(['Food', 'Equipment', 'Water treatments']);
    expect(first.config.revision).toBe(4);
    expect(state.catalog_config_events).toHaveLength(1);
    expect(state.catalog_config_events[0]).toMatchObject({ action: 'create', category: 'Water treatments', oldRevision: 3, newRevision: 4, changedByUserId: actor.id });

    const retry = await updateCatalogCategoryInTransaction(database, {} as ClientSession, actor, input);
    expect(retry.duplicate).toBe(true);
    expect(state.catalog_config_events).toHaveLength(1);
  });

  it('deactivates and reactivates without deleting category definitions or changing product assignments', async () => {
    const { database, state } = memoryDatabase();
    const deactivated = await updateCatalogCategoryInTransaction(database, {} as ClientSession, actor, command('deactivate', 'Food'));
    expect(deactivated.config.categories).toContain('Food');
    expect(deactivated.config.inactiveCategories).toContain('Food');
    expect(state.products[0].category).toBe('Food');
    const reactivated = await updateCatalogCategoryInTransaction(database, {} as ClientSession, actor, command('activate', 'Food', 4, '5a2f6597-271d-4748-82da-f81723c99d6f'));
    expect(reactivated.config.inactiveCategories).toEqual([]);
    expect(reactivated.config.revision).toBe(5);
    expect(state.products[0].category).toBe('Food');
  });

  it('rejects duplicate names regardless of case and rejects stale revisions', async () => {
    const { database } = memoryDatabase();
    await expect(updateCatalogCategoryInTransaction(database, {} as ClientSession, actor, command('create', 'food'))).rejects.toThrow('CATALOG_CATEGORY_EXISTS');
    await expect(updateCatalogCategoryInTransaction(database, {} as ClientSession, actor, command('create', 'Medicine', 2))).rejects.toThrow('CATALOG_CATEGORY_REVISION_CONFLICT');
  });

  it('initializes revision tracking when an existing catalog config has no revision', async () => {
    const { database, state } = memoryDatabase();
    delete state.catalog_config[0].revision;
    const result = await updateCatalogCategoryInTransaction(database, {} as ClientSession, actor, command('create', 'Plants', 1));
    expect(result.config.revision).toBe(2);
    expect(result.config.categories).toContain('Plants');
  });

  it('renames a category and updates only products belonging to it', async () => {
    const { database, state } = memoryDatabase();
    state.products.push({ id: 'other', category: 'Equipment', revision: 5 });
    const result = await updateCatalogCategoryInTransaction(database, {} as ClientSession, actor,
      catalogCategoryCommandSchema.parse({ ...command('create', 'Food'), action: 'rename', label: 'Fish feed' }));
    expect(result.config.categories).toEqual(['Fish feed', 'Equipment']);
    expect(state.products[0]).toMatchObject({ category: 'Fish feed', revision: 1 });
    expect(state.products[1]).toMatchObject({ category: 'Equipment', revision: 5 });
  });

  it('adds, renames, removes and restores custom types without changing stable IDs', async () => {
    const { database, state } = memoryDatabase();
    const apply = (action: string, expectedRevision: number, label?: string) =>
      updateCatalogCategoryInTransaction(database, {} as ClientSession, actor,
        catalogCategoryCommandSchema.parse({ kind: 'type', category: 'custom-test', eventId: 'aabf72cc-924a-4747-852d-915bcd76317' + expectedRevision, action, expectedRevision, label }));
    const added = await apply('create', 3, 'Test type');
    expect(isActiveProductType('equipment', added.config)).toBe(true);
    expect(isActiveProductType('custom-test', added.config)).toBe(true);
    state.products[0].type = 'custom-test';
    const renamed = await apply('rename', 4, 'Renamed type');
    expect(renamed.config.productTypes?.find(row => row.id === 'custom-test')?.label).toBe('Renamed type');
    const removed = await apply('deactivate', 5);
    expect(isActiveProductType('custom-test', removed.config)).toBe(false);
    expect(state.products[0].type).toBe('custom-test');
    const restored = await apply('activate', 6);
    expect(isActiveProductType('custom-test', restored.config)).toBe(true);
  });

  it('rejects invalid command names and unsupported characters', () => {
    expect(catalogCategoryCommandSchema.safeParse({ ...command('create', 'Plants'), category: '   ' }).success).toBe(false);
    expect(catalogCategoryCommandSchema.safeParse({ ...command('create', 'Plants'), category: 'Fish\nfood' }).success).toBe(false);
  });
});
