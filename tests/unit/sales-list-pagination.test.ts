import React from 'react';
import { Decimal128 } from 'mongodb';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';

const { requireUser, getAuthenticatedUser } = vi.hoisted(() => ({ requireUser: vi.fn(), getAuthenticatedUser: vi.fn() }));
vi.mock('@/lib/auth/current-user', () => ({ requireUser, getAuthenticatedUser }));
vi.mock('@/modules/dashboard/overview', () => ({ overviewDivisionScope: (role: string) => role === 'owner' ? ['aquarium-shop', 'aquarium-service'] : ['aquarium-shop'] }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: vi.fn() }) }));
vi.mock('next/link', () => ({ default: ({ children, prefetch, ...props }: React.ComponentProps<'a'> & { prefetch?: boolean }) => { void prefetch; return React.createElement('a', props, children); } }));

import { GET as exportSales } from '@/app/api/sales/history-export/route';
import SalesHistory from '@/app/dashboard/sales/page';
import ServiceInvoices from '@/app/dashboard/service/invoices/page';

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
      collection: (name: string) => name === 'sales' ? { countDocuments, find, aggregate: () => ({ next: async () => ({ total: '21000' }) }) } : { find: findAllocations },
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
    expect(document).toContain('210 invoices · Total LKR 21000.00');
    expect(document).toContain('aria-label="View invoice Invoice #201"');
    expect(document).toContain('Invoice, customer, product or IMEI');
    expect(document).toContain('productId=sku_TEST&amp;page=8');
  });
});

describe('Sales division separation', () => {
  it('keeps Shop and Service in their respective histories even if the URL names the other division', async () => {
    const row = { id: 'test-sale', customerName: 'Fixture customer', totalAmount: '100', paidAmount: '80', dueAmount: '20', items: [{ name: 'Separate service line', quantity: '1' }] };
    const sales = [
      { ...row, id: 'shop', invoiceNumber: 'SHOP-TEST', divisionId: 'aquarium-shop', occurredAt: new Date('2025-05-01T10:00:00+05:30') },
      { ...row, id: 'service', invoiceNumber: 'SERVICE-TEST', divisionId: 'aquarium-service' }
    ];
    const select = (query: { divisionId: { $in: string[] } }) => sales.filter(sale => query.divisionId.$in.includes(sale.divisionId));
    const find = vi.fn((query: Parameters<typeof select>[0]) => ({ toArray: async () => select(query) }));
    const countDocuments = vi.fn(async (query: Parameters<typeof select>[0]) => select(query).length);
    requireUser.mockResolvedValue({ user: {id:'owner', role:'owner', name:'QA Owner'}, database: {
      collection: (name: string) => name === 'sales' ? { find, countDocuments, aggregate: () => ({ next: async () => ({ total: '100' }) }) } : { find: () => ({ toArray: async () => [] }) }
    } });
    const shop = renderToStaticMarkup(await SalesHistory({ searchParams: Promise.resolve({ divisionId:'aquarium-service' }) }));
    const service = renderToStaticMarkup(await ServiceInvoices({ searchParams: Promise.resolve({ divisionId:'aquarium-shop' }) }));
    expect(shop).toContain('SHOP-TEST');
    expect(shop).toContain('All dates');
    expect(find.mock.calls[0][0]).not.toHaveProperty('occurredAt');
    expect(shop).not.toContain('SERVICE-TEST');
    expect(service).toContain('SERVICE-TEST');
    expect(service).not.toContain('SHOP-TEST');
    expect(service).not.toContain('Create a sale');
    expect(service).not.toContain('Sold items');
    expect(find.mock.calls.map(([query]) => query.divisionId.$in)).toEqual([['aquarium-shop'], ['aquarium-service']]);
  });
  it('does not let a cashier open the Service invoice list', async () => {
    const collection = vi.fn();
    requireUser.mockResolvedValue({ user: {id:'cashier',role:'cashier',name:'QA Cashier'}, database:{collection} });
    const service = renderToStaticMarkup(await ServiceInvoices({searchParams:Promise.resolve({})}));
    expect(service).toContain('Access denied');
    expect(collection).not.toHaveBeenCalled();
  });
});

describe('Sales history CSV', () => {
  it('scopes the cashier export and safely serializes spreadsheet data', async () => {
    const find = vi.fn(() => ({ toArray: async () => [{ id: 'shop', invoiceNumber: 'SHOP-TEST', customerName: '=1+2', totalAmount: '100', paidAmount: '80', dueAmount: '20', createdByUserId: 'cashier' }] }));
    getAuthenticatedUser.mockResolvedValue({ user: { id: 'cashier', role: 'cashier', name: 'QA Cashier' }, database: {
      collection: (name: string) => name === 'sales' ? { find } : { find: () => ({ toArray: async () => [] }) }
    } });
    const csvResponse = await exportSales(new Request('http://localhost/api/sales/history-export?q=%5B%2B&productId=sku_TEST&divisionId=aquarium-service'));
    expect(csvResponse.status).toBe(200);
    expect(csvResponse.headers.get('content-type')).toContain('text/csv');
    expect(await csvResponse.text()).toContain('"' + "'=1+2" + '"');
    expect(find).toHaveBeenCalledWith({
      divisionId: { $in: ['aquarium-shop'] }, createdByUserId: 'cashier', 'items.productId': 'sku_TEST',
      $or: expect.arrayContaining([{ customerName: { $regex: String.raw`\[\+`, $options: 'i' } }])
    }, expect.objectContaining({ limit: 5001, projection: expect.not.objectContaining({ 'items.name': 1 }) }));
    const denied = await exportSales(new Request('http://localhost/api/sales/history-export?scope=service'));
    expect(denied.status).toBe(403);
    expect(find).toHaveBeenCalledTimes(1);
  });
});

describe('Shop sold item display', () => {
  const shared = { totalAmount: '100', paidAmount: '100', dueAmount: '0', divisionId: 'aquarium-shop', createdByUserId: 'owner' };
  const documents = [
    { ...shared, id: 'sale-short', invoiceNumber: 'SHORT-SALE', items: [{ name: 'Shrimp & feed', quantity: Decimal128.fromString('2.000') }] },
    { ...shared, id: 'sale-long', invoiceNumber: 'LONG-SALE', items: Array.from({ length: 30 }, (_, index) => ({
      name: index === 27 ? 'Searchable nonfirst line' : `Synthetic long line ${index + 1}`,
      quantity: Decimal128.fromString(index === 27 ? '1.250' : '3.000'),
      costOfGoodsSold: 'PRIVATE-COST-SNAPSHOT'
    })) }
  ];

  function installRows() {
    const select = (filter: { $or?: Array<Record<string, { $regex: string; $options: string }>> }) => {
      const expression = filter.$or?.find(field => field['items.name'])?.['items.name'];
      return expression ? documents.filter(row => row.items.some(item => new RegExp(expression.$regex, expression.$options).test(item.name))) : documents;
    };
    const find = vi.fn((filter: Parameters<typeof select>[0], _options: object) => ({ toArray: async () => select(filter) }));
    requireUser.mockResolvedValue({ user: { id: 'owner', role: 'owner', name: 'QA Owner' }, database: {
      collection: (name: string) => name === 'sales'
        ? { find, countDocuments: async (filter: Parameters<typeof select>[0]) => select(filter).length, aggregate: () => ({ next: async () => ({ total: '100' }) }) }
        : { find: () => ({ toArray: async () => [] }) }
    } });
    return find;
  }

  it('renders small sales inline and places every remaining item in a native disclosure', async () => {
    const find = installRows();
    const html = renderToStaticMarkup(await SalesHistory({ searchParams: Promise.resolve({}) }));
    expect(find).toHaveBeenCalledWith(expect.objectContaining({ divisionId: { $in: ['aquarium-shop'] } }), expect.objectContaining({
      projection: expect.objectContaining({ 'items.name': 1, 'items.quantity': 1 }),
      limit: 25
    }));
    expect(html).toMatch(/SHORT-SALE.*Shrimp &amp; feed.*Qty 2/);
    expect(html).toContain('Show 28 more items');
    expect(html).toMatch(/<details.*Searchable nonfirst line.*Qty 1\.25.*Synthetic long line 30.*<\/details>/);
    expect(html).not.toContain('PRIVATE-COST-SNAPSHOT');
    expect(html.match(/<details/g)).toHaveLength(1);
  });

  it('finds a nonfirst saved product line and still renders the whole invoice item list', async () => {
    const find = installRows();
    const html = renderToStaticMarkup(await SalesHistory({ searchParams: Promise.resolve({ q: 'Searchable nonfirst line' }) }));
    expect(find).toHaveBeenCalledWith(expect.objectContaining({
      divisionId: { $in: ['aquarium-shop'] }, $or: expect.arrayContaining([{ 'items.name': { $regex: 'Searchable nonfirst line', $options: 'i' } }])
    }), expect.objectContaining({ projection: expect.objectContaining({ 'items.name': 1, 'items.quantity': 1 }) }));
    expect(html).not.toContain('SHORT-SALE');
    expect(html).toContain('LONG-SALE');
    expect(html).toContain('Synthetic long line 1');
    expect(html).toContain('Searchable nonfirst line');
    expect(html).toContain('Synthetic long line 30');
  });
});
