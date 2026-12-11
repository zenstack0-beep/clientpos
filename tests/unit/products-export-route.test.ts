import { beforeEach, describe, expect, it, vi } from 'vitest';
import { getAuthenticatedUser } from '@/lib/auth/current-user';
import { GET } from '@/app/api/products/export/route';

vi.mock('@/lib/auth/current-user', () => ({ getAuthenticatedUser: vi.fn() }));

type ExportProduct = {
  id: string; name: string; sku: string; barcode?: string; brand?: string; category: string; type: string;
  unitId: string; retailPrice: string; minimumStock: string; trackStock: boolean; active: boolean;
  cost: string; wholesalePrice: string; supplierName: string;
};

function makeProductCursor(products: ExportProduct[]) {
  const pending = [...products, null];
  const cursor = {
    next: vi.fn(async () => pending.shift() || null),
    close: vi.fn(async () => undefined),
    sort: vi.fn(function (this: typeof cursor) { return this; })
  };
  return cursor;
}

function makeContext(role: string, products: ExportProduct[]) {
  const cursor = makeProductCursor(products);
  const find = vi.fn(() => cursor);
  const findOne = vi.fn(async () => ({ units: [{ id: 'each', name: 'Each' }] }));
  const database = {
    collection: vi.fn((name: string) => name === 'catalog_config' ? { findOne } : { find })
  };
  vi.mocked(getAuthenticatedUser).mockResolvedValue({
    user: { id: 'user-1', name: 'Test User', username: 'test@example.com', role, active: true, sessionVersion: 1 },
    database
  } as unknown as Awaited<ReturnType<typeof getAuthenticatedUser>>);
  return { cursor, find, findOne, database };
}

const activeProduct: ExportProduct = {
  id: 'active-1', name: 'Blue Fish', sku: 'BW-1', barcode: '123', brand: 'Blue Water', category: 'Live fish',
  type: 'live_fish', unitId: 'each', retailPrice: '150.00', minimumStock: '2', trackStock: true,
  active: true, cost: '777.77', wholesalePrice: '888.88', supplierName: 'Private Supplier'
};
const inactiveProduct = { ...activeProduct, id: 'inactive-1', name: 'Retired Fish', sku: 'BW-OLD', active: false };

describe('GET /api/products/export', () => {
  beforeEach(() => vi.clearAllMocks());

  it('requires an authenticated session', async () => {
    vi.mocked(getAuthenticatedUser).mockResolvedValue(null);
    const response = await GET(new Request('https://example.test/api/products/export'));
    expect(response.status).toBe(401);
  });

  it('rejects signed-in users without products.read before querying data', async () => {
    const { database } = makeContext('accountant', [activeProduct]);
    const response = await GET(new Request('https://example.test/api/products/export'));
    expect(response.status).toBe(403);
    expect(database.collection).not.toHaveBeenCalled();
  });

  it('exports active products only and excludes accounting and supplier fields for cashiers', async () => {
    const { cursor, find } = makeContext('cashier', [activeProduct]);
    const request = new Request('https://example.test/api/products/export');
    const response = await GET(request);
    const csv = await response.text();
    const [filter, options] = find.mock.calls[0] as unknown as [Record<string, unknown>, { projection: Record<string, number>; batchSize: number; signal: AbortSignal }];

    expect(response.headers.get('Content-Type')).toBe('text/csv; charset=utf-8');
    expect(response.headers.get('Cache-Control')).toBe('no-store');
    expect(filter).toEqual({ active: true });
    expect(options.batchSize).toBe(100);
    expect(options.signal).toBe(request.signal);
    expect(options.projection.cost).toBeUndefined();
    expect(options.projection.wholesalePrice).toBeUndefined();
    expect(csv).toContain('Blue Fish');
    expect(csv).not.toContain('Retired Fish');
    expect(csv).not.toContain('777.77');
    expect(csv).not.toContain('888.88');
    expect(csv).not.toContain('Private Supplier');
    expect(cursor.close).toHaveBeenCalledOnce();
  });

  it('includes inactive products and accounting fields only for authorized owners', async () => {
    const { cursor, find } = makeContext('owner', [activeProduct, inactiveProduct]);
    const response = await GET(new Request('https://example.test/api/products/export'));
    const csv = await response.text();
    const [filter, options] = find.mock.calls[0] as unknown as [Record<string, unknown>, { projection: Record<string, number> }];

    expect(filter).toEqual({});
    expect(options.projection.cost).toBe(1);
    expect(options.projection.wholesalePrice).toBe(1);
    expect(csv).toContain('"wholesale_price","purchase_cost"');
    expect(csv).toContain('"888.88","777.77"');
    expect(csv).toContain('Retired Fish');
    expect(csv).not.toContain('Private Supplier');
    expect(cursor.close).toHaveBeenCalledOnce();
  });
});
