import React from 'react';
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
    const row = { id: 'test-sale', customerName: 'Fixture customer', totalAmount: '100', paidAmount: '80', dueAmount: '20' };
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

describe('Invoice status presentation', () => {
  it('shows one current status while preserving payment details', async () => {
    const shared = { customerName: 'Fixture', totalAmount: '100', paidAmount: '100', dueAmount: '0' };
    const sales = [
      { ...shared, id: 'paid', invoiceNumber: 'TEST-PAID' },
      { ...shared, id: 'returned', invoiceNumber: 'TEST-RETURNED', dueAmount: '25' },
      { ...shared, id: 'due', invoiceNumber: 'TEST-DUE', paidAmount: '0', dueAmount: '100', payments: [{ status: 'unverified' }] },
      { ...shared, id: 'void', invoiceNumber: 'TEST-VOID', status: 'void' },
      { ...shared, id: 'adjusted', invoiceNumber: 'TEST-ADJUSTED', status: 'void', reversal: { kind: 'adjust' } }
    ];
    requireUser.mockResolvedValue({ user: { id: 'owner', role: 'owner', name: 'Owner' }, database: {
      collection: (name: string) => name === 'sales' ? {
        countDocuments: async () => sales.length,
        find: () => ({ toArray: async () => sales }),
        aggregate: () => ({ next: async () => null })
      } : { find: () => ({ toArray: async () => name === 'sale_returns' ? [{ saleId: 'returned' }, { saleId: 'void' }] : [] }) }
    } });
    const output = renderToStaticMarkup(await SalesHistory({ searchParams: Promise.resolve({}) }));
    expect(output).toContain('data-tone="success">Completed</span>');
    expect(output).toContain('data-tone="warning">Balance due</span>');
    expect(output).toContain('LKR 100.00 remaining');
    expect(output).toContain('Payment verification pending');
    expect(output).toContain('data-tone="danger">Void</span>');
    expect(output).toContain('data-tone="neutral">Adjusted</span>');
    expect(output).toContain('LKR 25.00 remaining');
    expect(output).toContain('data-tone="neutral">Return recorded</span>');
    const statuses = [...output.matchAll(/data-label="Status">([\s\S]*?)<\/td>/g)].map(match => match[1]);
    expect(statuses).toHaveLength(5);
    expect(statuses.every(cell => (cell.match(/<span/g) || []).length === 1)).toBe(true);
    expect(statuses.find(cell => cell.includes('Return recorded'))).not.toContain('Completed');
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
    }, expect.objectContaining({ limit: 5001 }));
    const denied = await exportSales(new Request('http://localhost/api/sales/history-export?scope=service'));
    expect(denied.status).toBe(403);
    expect(find).toHaveBeenCalledTimes(1);
  });
});
