import { describe, expect, it } from 'vitest';
import { buildProductCsv, createProductCsvStream, type ProductCsvRow } from '@/lib/catalog/product-csv';

const product: ProductCsvRow = {
  id: 'product-1', name: 'Fish, "Blue"', sku: 'BW-101', barcode: '123456', brand: 'Blue Water',
  category: 'Live fish', type: 'live_fish', unit: 'Each', retailPrice: '150.00', wholesalePrice: '120.00',
  cost: '90.00', minimumStock: '2', trackStock: true, active: true
};

describe('product CSV export', () => {
  it('quotes cells, escapes double quotes, and emits spreadsheet-compatible UTF-8 CSV', () => {
    const csv = buildProductCsv([product], false);
    expect(csv.startsWith('\uFEFF')).toBe(true);
    expect(csv).toContain('"Fish, ""Blue"""');
    expect(csv).toContain('"product_id","name","sku"');
    expect(csv.endsWith('\r\n')).toBe(true);
  });

  it('prefixes formula-like cells so spreadsheet software treats them as text', () => {
    const csv = buildProductCsv([{ ...product, name: '=1+1', sku: '@SUM(A1:A2)', barcode: '+cmd', brand: ' -text' }], false);
    expect(csv).toContain('"\'=1+1"');
    expect(csv).toContain('"\'@SUM(A1:A2)"');
    expect(csv).toContain('"\'+cmd"');
    expect(csv).toContain('"\' -text"');
  });

  it('includes purchase cost and wholesale price only when the caller authorizes them', () => {
    const standard = buildProductCsv([product], false);
    expect(standard).not.toContain('purchase_cost');
    expect(standard).not.toContain('wholesale_price');
    expect(standard).not.toContain('90.00');
    const accounting = buildProductCsv([product], true);
    expect(accounting).toContain('"wholesale_price","purchase_cost"');
    expect(accounting).toContain('"120.00","90.00"');
  });

  it('streams rows one at a time and produces the same CSV as the visible export', async () => {
    const rows = [product, { ...product, id: 'product-2', name: 'Goldfish' }];
    let nextCalls = 0;
    let closeCalls = 0;
    const stream = createProductCsvStream({
      async next() { return rows[nextCalls++] || null; },
      async close() { closeCalls += 1; }
    }, row => row, true);
    const reader = stream.getReader();
    const decoder = new TextDecoder('utf-8', { ignoreBOM: true });
    let output = '';
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      output += decoder.decode(value);
    }
    expect(nextCalls).toBe(rows.length + 1);
    expect(closeCalls).toBe(1);
    expect(output).toBe(buildProductCsv(rows, true));
  });

  it('closes the cursor when the download is cancelled before reading product rows', async () => {
    let nextCalls = 0;
    let closeCalls = 0;
    const stream = createProductCsvStream({
      async next() { nextCalls += 1; return product; },
      async close() { closeCalls += 1; }
    }, row => row, false);
    const reader = stream.getReader();
    await reader.read();
    await reader.cancel();
    expect(nextCalls).toBe(0);
    expect(closeCalls).toBe(1);
  });

  it('closes the cursor when the request is aborted', async () => {
    let closeCalls = 0;
    const abortController = new AbortController();
    const stream = createProductCsvStream({
      async next() { return product; },
      async close() { closeCalls += 1; }
    }, row => row, false, abortController.signal);
    const reader = stream.getReader();
    await reader.read();
    abortController.abort();
    expect(await reader.read()).toMatchObject({ done: true });
    expect(closeCalls).toBe(1);
  });

  it('closes the cursor and errors the download when reading a row fails', async () => {
    const failure = new Error('cursor failed');
    let closeCalls = 0;
    const stream = createProductCsvStream({
      async next() { throw failure; },
      async close() { closeCalls += 1; }
    }, row => row, false);
    const reader = stream.getReader();
    await reader.read();
    await expect(reader.read()).rejects.toBe(failure);
    expect(closeCalls).toBe(1);
  });
});
