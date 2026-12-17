import Decimal from 'decimal.js';
import { settlePosTender } from '@/modules/shop/pos-tender';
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
const cashSessionId = '2aed2024-2022-4d40-b333-3a15da913e76';
const deviceId = 'fixture-cash-device';
function fixture(override: Partial<typeof defaultBusinessSettings> = {}, price = '1500.00', customerType = 'wholesale', wholesale: string | null = '1250.00') {
  const insertSale = vi.fn(); const stock = vi.fn(); const journal = vi.fn(); const drawer = vi.fn().mockResolvedValue({ matchedCount: 1 });
  const account = (id: string) => ({ id });
  const seedAccount = vi.fn();
  const collections: Record<string, object> = {
    sales: { findOne: async () => null, insertOne: insertSale }, divisions: { findOne: async () => ({ id: base.divisionId }) },
    inventory_locations: { findOne: async () => ({ id: base.locationId }) },
    customers: { findOne: async () => ({ id: customerId, type: customerType, creditLimit: M('0'), active: true, name: 'Synthetic customer' }) },
    customer_balances: { findOne: async () => null },
    catalog_config: { findOne: async () => ({ units: [{ id: 'each', precision: 0 }] }) },
    business_config: { findOne: async () => ({ settings: { ...defaultBusinessSettings, ...override } }) },
    products: { findOne: async () => ({
      id: productId, name: 'Synthetic filter', type: 'equipment', sku: 'TEST-FILTER', unitId: 'each', trackStock: true,
      retailPrice: M(price), ...(wholesale === null ? {} : { wholesalePrice: M(wholesale) }), cost: M('1.00')
    }) },
    stock_balances: { findOne: async () => ({
      _id: productId + '|aquarium-shop', onHand: M('5'), reserved: M('0'), offlineAllocated: M('0'), weightedAverageCost: M('1000')
    }), replaceOne: stock },
    inventory_movements: { insertOne: vi.fn() },
    document_counters: { updateOne: vi.fn(), findOne: async () => ({ value: 1 }) },
    journal_entries: { findOne: async () => null, insertOne: journal },
    cash_sessions: { findOne: async () => ({ id: cashSessionId, locationId: base.locationId, deviceId }), updateOne: drawer },
    schema_migrations: { updateOne: vi.fn() },
    chart_of_accounts: { updateOne: seedAccount, find: (query: { id: { $in: string[] } }) => ({ toArray: async () => query.id.$in.map(account) }) },
  };
  const db = { collection: (name: string) => { if (!collections[name]) throw new Error('Unmocked ' + name); return collections[name]; } } as unknown as Db;
  return { db, insertSale, stock, journal, drawer, seedAccount };
}

describe('Shop POS server discount guard', () => {
  it('posts a Shop cheque as a noncash unverified declaration to its own clearing account', async () => {
    const f = fixture();
    const draft = saleSchema.parse({ ...base, items: [item], originMode: 'offline', payments: [{ method: 'cheque', amount: '1500.00' }] });
    const sale = await createSaleInTransaction(f.db, session, actor, draft);
    expect(sale).toMatchObject({ paidAmount: '1500.00', dueAmount: '0.00', changeAmount: '0.00' });
    expect(f.insertSale.mock.calls[0][0]).toMatchObject({
      cashSessionId: null, payments: [{ method: 'cheque', amount: M('1500.00'), status: 'unverified' }]
    });
    expect(f.drawer).not.toHaveBeenCalled();
    expect(f.seedAccount).toHaveBeenCalledWith({ id: 'account-1030' }, expect.objectContaining({ $setOnInsert: expect.objectContaining({ type: 'asset' }) }), expect.objectContaining({ upsert: true }));
    expect(f.journal.mock.calls[0][0].lines).toContainEqual(expect.objectContaining({ accountId: 'account-1030', debit: M('1500.00'), credit: M('0.00') }));
    expect(f.journal.mock.calls[0][0].lines.map((line: { accountId: string }) => line.accountId)).not.toContain('account-1000');
    expect(saleSchema.safeParse({ ...draft, divisionId: 'aquarium-service' }).success).toBe(false);
  });

  it('never uses a cheque for change or accepts a noncash overpayment', () => {
    const cheque = { method: 'cheque' as const, amount: '100.00' };
    const payment = settlePosTender(new Decimal('150.00'), [cheque, { method: 'cash', amount: '55.00' }]);
    expect(payment.payments).toEqual([cheque, { method: 'cash', amount: '50.00' }]);
    expect(payment.change.toFixed(2)).toBe('5.00');
    expect(() => settlePosTender(new Decimal('90.00'), [cheque])).toThrow('PAYMENT_EXCEEDS_TOTAL');
  });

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


describe('Shop POS cash change', () => {
  it.each(['online', 'offline'] as const)('posts 1,950 for 2,000 cash and returns exactly 50 change (%s)', async originMode => {
    const f = fixture({}, '1950');
    const draft = saleSchema.parse({ ...base, originMode, cashSessionId, items: [item], payments: [{ method: 'cash', amount: '2000' }] });
    const result = await createSaleInTransaction(f.db, session, { ...actor, deviceId }, draft);
    expect(result).toMatchObject({ totalAmount: '1950.00', paidAmount: '1950.00', dueAmount: '0.00', changeAmount: '50.00' });
    const [stored] = f.insertSale.mock.calls[0];
    expect(String(stored.cashTenderedAmount)).toBe('2000.00');
    expect(String(stored.cashChangeAmount)).toBe('50.00');
    expect(String(stored.payments[0].amount)).toBe('1950.00');
    expect(f.drawer).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ $inc: { cashSales: M('1950.00') } }), expect.anything());
    expect(f.journal.mock.calls[0][0].lines.map((line: { accountId: string; debit: unknown }) => [line.accountId, String(line.debit)])).toContainEqual(['account-1000', '1950.00']);
  });

  it('deducts change from cash only, including when cash is split across rows', () => {
    const tender = settlePosTender(new Decimal(1950), [{ method: 'cash', amount: '1000' }, { method: 'card', amount: '900' }, { method: 'cash', amount: '100' }]);
    expect(tender.payments).toEqual([{ method: 'cash', amount: '1000' }, { method: 'card', amount: '900' }, { method: 'cash', amount: '50.00' }]);
    expect(tender.change.toFixed(2)).toBe('50.00');
    expect(tender.appliedCash.toFixed(2)).toBe('1050.00');
  });

  it('rejects non-cash overpayment and preserves the no-change rule outside Shop POS', () => {
    for (const method of ['card', 'bank_transfer', 'customer_advance'] as const) {
      expect(() => settlePosTender(new Decimal(1950), [{ method, amount: '2000' }, { method: 'cash', amount: '100' }])).toThrow('PAYMENT_EXCEEDS_TOTAL');
    }
    expect(() => settlePosTender(new Decimal(1950), [{ method: 'cash', amount: '2000' }], false)).toThrow('PAYMENT_EXCEEDS_TOTAL');
  });

  it('still requires an open register when receiving cash for a sale', async () => {
    const f = fixture({}, '1950');
    const draft = saleSchema.parse({ ...base, items: [item], payments: [{ method: 'cash', amount: '2000' }] });
    await expect(createSaleInTransaction(f.db, session, actor, draft)).rejects.toThrow('CASH_SESSION_REQUIRED');
    expect(f.insertSale).not.toHaveBeenCalled();
  });
});

describe('Shop POS price tiers', () => {
  it('calculates the stored bill at the selected retail price even when wholesale is configured', async () => {
    const f = fixture({}, '1500.00', 'retail');
    const draft = saleSchema.parse({ ...base, customerId, items: [item], payments: [{ method: 'bank_transfer', amount: '1500.00' }] });
    expect(await createSaleInTransaction(f.db, session, actor, draft)).toMatchObject({ totalAmount: '1500.00' });
    expect(String(f.insertSale.mock.calls[0][0].items[0].unitPrice)).toBe('1500.00');
  });
  it.each(['online','offline'] as const)('never bills retail when a wholesale price is missing (%s)', async originMode => {
    const f = fixture({}, '1500.00', 'wholesale', null);
    const draft = saleSchema.parse({ ...base, customerId, originMode, items: [item], payments: [{ method: 'bank_transfer', amount: '1500.00' }] });
    await expect(createSaleInTransaction(f.db, session, actor, draft)).rejects.toThrow('WHOLESALE_PRICE_UNAVAILABLE');
    expect(f.insertSale).not.toHaveBeenCalled();
    expect(f.stock).not.toHaveBeenCalled();
  });
});
