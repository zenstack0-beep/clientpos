import { describe, expect, it } from 'vitest';
import { buildProductCsv, type ProductCsvRow } from '@/lib/catalog/product-csv';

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
});
