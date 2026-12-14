import { renderToStaticMarkup } from 'react-dom/server';
import { Decimal128, MongoClient } from 'mongodb';
import { loadOverviewSummary } from '@/modules/dashboard/overview';
import { expect, it, vi } from 'vitest';
import Inventory from '@/app/dashboard/inventory/page';
import Purchases from '@/app/dashboard/purchases/page';

const { requireUser } = vi.hoisted(() => ({ requireUser: vi.fn() }));
vi.mock('@/lib/auth/current-user', () => ({ requireUser }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh() {} }) }));

const owner = { role: 'owner', id: 'owner', name: 'QA owner' };
const rows = <T,>(data: T[]) => ({ toArray: async () => data });

it('keeps archived stock and its value visible without marking it for sale', async () => {
  const findProducts = vi.fn(() => rows([{ id: 'archived-with-stock', active: false, name: 'Retired fixture', trackStock: true, sku: 'OLD-01', unitId: 'piece' }]));
  requireUser.mockResolvedValue({ user: owner, database: { collection: (name: string) => ({
    products: { find: findProducts },
    inventory_locations: { find: () => rows([{ id: 'aquarium-shop', name: 'Shop', divisionIds: ['aquarium-shop'] }]) },
    stock_balances: { find: () => rows([{ productId: 'archived-with-stock', locationId: 'aquarium-shop', onHand: '4', stockValue: '200.00' }]) },
    catalog_config: { findOne: async () => ({ units: [{ id: 'piece', name: 'Piece' }] }) },
    inventory_movements: { find: () => rows([]), countDocuments: async () => 0 }
  } as Record<string, unknown>)[name] } });
  const markup = renderToStaticMarkup(await Inventory({ searchParams: Promise.resolve({}) }));
  expect(findProducts).toHaveBeenCalledWith({ $or: [{ active: true }, { id: { $in: ['archived-with-stock'] } }] }, expect.any(Object));
  expect(markup).toContain('Retired fixture');
  expect(markup).toContain('Archived · not for sale');
  expect(markup).toContain('4 on hand · 0 available');
  expect(markup).toContain('LKR 200.00');
});

it('shows subsequent payments as Paid, but return credits only reduce the open purchase balance', async () => {
  const purchase = { id: 'one', purchaseNumber: 'BWP-QA-1', supplierInvoiceNumber: 'QA', supplierName: 'QA supplier', divisionId: 'aquarium-shop', locationId: 'main-warehouse', totalAmount: '1000.00', paidAmount: '100.00', dueAmount: '900.00', occurredAt: new Date('2026-12-14T00:00:00Z') };
  const allocationFind = vi.fn(() => rows([{ purchaseId: 'one', amount: '300.00' }, { purchaseId: 'one', amount: '600.00', sourceType: 'purchase-return-credit' }]));
  const productFind = vi.fn(() => rows([]));
  const supplierFind = vi.fn(() => rows([]));
  requireUser.mockResolvedValue({ user: owner, database: { collection: (name: string) => ({
    products: { find: productFind },
    suppliers: { find: supplierFind },
    inventory_locations: { find: () => rows([]) },
    supplier_balances: { find: () => rows([]) },
    catalog_config: { findOne: async () => null },
    cash_sessions: { findOne: async () => null },
    purchases: { find: () => rows([purchase]), countDocuments: async () => 1 },
    supplier_payment_allocations: { find: allocationFind }
  } as Record<string, unknown>)[name] } });
  const markup = renderToStaticMarkup(await Purchases({ searchParams: Promise.resolve({}) }));
  expect(productFind).toHaveBeenCalledWith(expect.anything(), expect.not.objectContaining({ limit: expect.any(Number) }));
  expect(supplierFind).toHaveBeenCalledWith(expect.anything(), expect.not.objectContaining({ limit: expect.any(Number) }));
  expect(allocationFind).toHaveBeenCalledWith({ purchaseId: { $in: ['one'] } }, expect.any(Object));
  expect(markup).toMatch(/data-label="Paid"[^>]*>LKR 400.00/);
  expect(markup).toMatch(/data-label="Balance \/ status"[^>]*>LKR 0.00/);
});

it.skipIf(!process.env.BW_DASHBOARD_TEST_MONGO_PORT)('values physical stock on the dashboard without counting archived products as active', async () => {
  const port = Number(process.env.BW_DASHBOARD_TEST_MONGO_PORT);
  if (!Number.isInteger(port) || port < 1024 || port > 65535) throw new Error('A loopback test port is required.');
  const client = new MongoClient('mongodb://127.0.0.1:' + port, { serverSelectionTimeoutMS: 3000 });
  const db = client.db('dashboard_value_qa_' + crypto.randomUUID().replaceAll('-', ''));
  try {
    const d = Decimal128.fromString;
    await db.collection('divisions').insertOne({ id: 'aquarium-shop', name: 'Shop', active: true });
    await db.collection('inventory_locations').insertOne({ id: 'aquarium-shop', name: 'Shop', active: true, divisionIds: ['aquarium-shop'] });
    await db.collection('products').insertMany([
      { id: 'live', active: true, trackStock: true, minimumStock: d('5') },
      { id: 'archived', active: false, trackStock: true, minimumStock: d('30') }
    ]);
    await db.collection('stock_balances').insertMany([
      { productId: 'live', locationId: 'aquarium-shop', onHand: d('1'), reserved: d('0'), stockValue: d('100') },
      { productId: 'archived', locationId: 'aquarium-shop', onHand: d('3'), reserved: d('0'), stockValue: d('200') }
    ]);
    const summary = await loadOverviewSummary(db, owner, { divisionId: 'aquarium-shop', locationId: null, from: '2026-12-14', to: '2026-12-14' });
    expect(summary.financial?.inventoryValue).toBe('300.00');
    expect(summary.operations).toMatchObject({ productCount: 1, trackedProductCount: 1, lowStockCount: 1,
      inventoryValueByLocation: [{ locationId: 'aquarium-shop', value: '300.00' }]
    });
  } finally {
    await db.dropDatabase();
    await client.close();
  }
});
