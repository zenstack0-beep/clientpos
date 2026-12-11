import { Decimal128, type ClientSession, type Db } from 'mongodb';
import { describe, expect, it, vi } from 'vitest';
import { defaultBusinessSettings } from '@/lib/settings/business-settings';
import { createSaleInTransaction } from '@/modules/shop/sales';
import { saleSchema } from '@/lib/validation/sale';

const M = Decimal128.fromString;
const productId = '77a803bc-9dd5-4cec-b34e-7196cb755257';
const saleId = '3623b57d-08a4-44a8-abfe-daa83e9a1c70';
const base = { saleId, divisionId: 'aquarium-shop', locationId: 'aquarium-shop' };
const customerId = 'bc030fd4-c8a4-4ad9-88b7-47fcbf9077c2';
const actor = { id: 'owner-fixture', role: 'owner' };
const session = {} as ClientSession;
const item = { productId, quantity: '1' };
function fixture(override: Partial<typeof defaultBusinessSettings> = {}) {
  const insertSale = vi.fn(); const stock = vi.fn();
  const account = (id: string) => ({ id });
  const collections: Record<string, object> = {
    sales: { findOne: async () => null, insertOne: insertSale }, divisions: { findOne: async () => ({ id: base.divisionId }) },
    inventory_locations: { findOne: async () => ({ id: base.locationId }) },
    customers: { findOne: async () => ({ id: customerId, type: 'wholesale', creditLimit: M('0'), active: true, name: 'Synthetic customer' }) },
    customer_balances: { findOne: async () => null },
    catalog_config: { findOne: async () => ({ units: [{ id: 'each', precision: 0 }] }) },
    business_config: { findOne: async () => ({ settings: { ...defaultBusinessSettings, ...override } }) },
    products: { findOne: async () => ({
      id: productId, name: 'Synthetic filter', type: 'equipment', sku: 'TEST-FILTER', unitId: 'each', trackStock: true,
      retailPrice: M('1500.00'), wholesalePrice: M('1250.00'), cost: M('1.00')
    }) },
    stock_balances: { findOne: async () => ({
      _id: productId + '|aquarium-shop', onHand: M('5'), reserved: M('0'), offlineAllocated: M('0'), weightedAverageCost: M('1000')
    }), replaceOne: stock },
    inventory_movements: { insertOne: vi.fn() },
    document_counters: { updateOne: vi.fn(), findOne: async () => ({ value: 1 }) },
    journal_entries: { findOne: async () => null, insertOne: vi.fn() },
    chart_of_accounts: { find: (query: { id: { $in: string[] } }) => ({ toArray: async () => query.id.$in.map(account) }) },
  };
  const db = { collection: (name: string) => { if (!collections[name]) throw new Error('Unmocked ' + name); return collections[name]; } } as unknown as Db;
  return { db, insertSale, stock };
}

describe('Shop POS server discount guard', () => {
  it('rejects discounted prices below weighted cost even for the owner and old amount-only clients', async () => {
    const f = fixture();
    const byItem = saleSchema.parse({ ...base, items: [{ ...item, discount: { mode: 'amount', value: '501.00' } }] });
    await expect(createSaleInTransaction(f.db, session, actor, byItem)).rejects.toThrow('DISCOUNT_EXCEEDS_MARGIN');
    const oldClient = saleSchema.parse({ ...base, items: [item], invoiceDiscount: '501.00' });
    await expect(createSaleInTransaction(f.db, session, actor, oldClient)).rejects.toThrow('DISCOUNT_EXCEEDS_MARGIN');
    expect(f.insertSale).not.toHaveBeenCalled();
  });

  it('computes both percentages on server wholesale price and stores cent-exact invoice rows', async () => {
    const f = fixture();
    const draft = saleSchema.parse({
      ...base, customerId, items: [{ ...item, discount: { mode: 'percent', value: '10' } }],
      invoiceDiscountSelection: { mode: 'percent', value: '10' }, payments: [{ method: 'bank_transfer', amount: '1012.50' }]
    });
    const result = await createSaleInTransaction(f.db, session, actor, draft);
    expect(result.totalAmount).toBe('1012.50');
    const [stored] = f.insertSale.mock.calls[0];
    expect(String(stored.discountAmount)).toBe('112.50');
    expect(String(stored.items[0].discountAmount)).toBe('237.50');
    expect(String(stored.items[0].costOfGoodsSold)).toBe('1000.00');
    expect(f.stock).toHaveBeenCalledTimes(1);
  });

  it('applies the combined configured discount limit and protects permission checks', async () => {
    const f = fixture({ maxCashierDiscountPercent: 10 });
    const draft = saleSchema.parse({ ...base, items: [{ ...item, discount: { mode: 'percent', value: '10' } }], invoiceDiscountSelection: { mode: 'amount', value: '1.00' } });
    await expect(createSaleInTransaction(f.db, session, actor, draft)).rejects.toThrow('DISCOUNT_LIMIT_EXCEEDED');
    await expect(createSaleInTransaction(f.db, session, { ...actor, role: 'cashier' }, draft)).rejects.toThrow('DISCOUNT_NOT_AUTHORIZED');
  });
});
