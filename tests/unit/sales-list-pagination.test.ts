import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';

const { requireUser } = vi.hoisted(() => ({ requireUser: vi.fn() }));
vi.mock('@/lib/auth/current-user', () => ({ requireUser }));
vi.mock('@/modules/dashboard/overview', () => ({ overviewDivisionScope: () => ['aquarium-shop'] }));
vi.mock('next/link', () => ({ default: ({ href, children }: React.PropsWithChildren<{ href: string }>) => React.createElement('a', { href }, children) }));

import SalesHistory from '@/app/dashboard/sales/page';

describe('Sales history paging', () => {
  it('queries page nine with the same cashier and filters, and links back without discarding filters', async () => {
    const docs = Array.from({ length: 210 }, (_, i) => ({
      id: 'sale-' + (i + 1), invoiceNumber: 'Invoice #' + (i + 1), customerName: 'Synthetic customer',
      totalAmount: '100', paidAmount: '100', dueAmount: '0', occurredAt: new Date('2026-12-08T10:00:00+05:30'),
    }));
    const countDocuments = vi.fn(async () => docs.length);
    const find = vi.fn((_filter: object, { skip, limit }: { skip: number; limit: number }) => ({ toArray: async () => docs.slice(skip, skip + limit) }));
    const findAllocations = vi.fn((_filter: object) => ({ toArray: async () => [] }));
    requireUser.mockResolvedValue({ user: { id: 'synthetic-cashier', role: 'cashier', name: 'QA cashier' }, database: {
      collection: (name: string) => name === 'sales' ? { countDocuments, find } : { find: findAllocations },
    } });
    const query = { page: '9', divisionId: 'fish-farm', locationId: 'blocked-location', productId: 'sku_TEST' };
    const document = renderToStaticMarkup(await SalesHistory({ searchParams: Promise.resolve(query) }));
    const scoped = { divisionId: { $in: ['aquarium-shop'] }, createdByUserId: 'synthetic-cashier', 'items.productId': 'sku_TEST' };
    expect(countDocuments).toHaveBeenCalledWith(scoped);
    expect(find).toHaveBeenCalledWith(scoped, expect.objectContaining({ skip: 200, limit: 25, sort: { createdAt: -1, _id: -1 } }));
    expect(findAllocations.mock.calls[0][0]).toEqual({ saleId: { $in: docs.slice(200).map(row => row.id) } });
    expect(document).toContain('Invoice #201');
    expect(document).not.toContain('Invoice #200');
    expect(document).toContain('Page 9 of 9');
    expect(document).toContain('productId=sku_TEST&amp;page=8');
  });
});
