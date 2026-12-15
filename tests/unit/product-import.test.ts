import { describe, expect, it } from 'vitest';
import { buildProductImportTemplate, parseProductImportCsv } from '@/lib/catalog/product-import';
import { productImportPreviewSchema, productImportRecordSchema } from '@/lib/validation/product-import';

const config = {
  categories: ['Fish'], units: [{ id: 'each', precision: 0 }], suppliers: [{ id: 'e18ee09f-dc10-4c32-a782-76c359e10aac', name: 'West Shore' }]
};
const header = 'name,sku,barcode,description,brand,supplierName,category,type,unitId,cost,retailPrice,wholesalePrice,minimumStock,trackStock';
const row = (name = 'Blue fish', sku = 'F-01', barcode = '123456') => `${name},${sku},${barcode},,,,Fish,live_fish,each,2.00,3.00,,1,true`;

describe('product CSV import parsing and validation', () => {
  it('downloads a header-only UTF-8 template with all supported product fields', () => {
    expect(buildProductImportTemplate()).toBe(`\uFEFF${header}\r\n`);
  });

  it('parses quoted commas, escaped quotes, and multi-line descriptions', () => {
    const result = parseProductImportCsv(`${header}\r\n"Blue, ""premium"" fish",F-01,123456,"First line\nsecond line",,West Shore,Fish,live_fish,each,2.00,3.00,,1,true`, config);
    expect(result.error).toBeUndefined();
    expect(result.rows[0].record).toMatchObject({ name: 'Blue, "premium" fish', description: 'First line\nsecond line', supplierId: config.suppliers[0].id, category: 'Fish' });
  });

  it('keeps physical CSV row numbers across quoted newlines and blank lines for audit details', () => {
    const result = parseProductImportCsv(`${header}\n"Blue fish",F-01,,"line one\nline two",,,Fish,live_fish,each,2,3,,1,true\n\n${row('Second fish', 'F-02', '')}`, config);
    expect(result.rows.map(item => item.rowNumber)).toEqual([2, 5]);
  });

  it('reports field errors for unsupported categories, units, suppliers, precision and prices', () => {
    const result = parseProductImportCsv(`${header}\nFish,A-1,,,,Missing supplier,Fish,live_fish,each,2.00,3.00,,1,true\nOther,A-2,,,,,Unknown,live_fish,missing,4.00,3.00,,1,true\nFish,A-3,,,,,Fish,live_fish,each,2.00,3.00,,1.2,true`, config);
    expect(result.rows[0].errors.join(' ')).toContain('Supplier name');
    expect(result.rows[1].errors.join(' ')).toContain('active configured category');
    expect(result.rows[1].errors.join(' ')).toContain('configured unit');
    expect(result.rows[1].errors.join(' ')).toContain('below purchase cost');
    expect(result.rows[2].errors.join(' ')).toContain('decimal places');
  });

  it('marks every row that repeats an SKU or barcode within the file', () => {
    const result = parseProductImportCsv(`${header}\n${row('One', 'F-01', '123456')}\n${row('Two', 'f-01', '123456')}`, config);
    expect(result.rows.every(item => item.duplicateFields.includes('sku') && item.duplicateFields.includes('barcode'))).toBe(true);
    expect(result.rows.every(item => item.errors.length > 0)).toBe(true);
  });

  it('accepts multiple blank SKUs and barcodes without treating blanks as duplicates', () => {
    const a = row('One', '', ''), b = row('Two', '', '');
    const result = parseProductImportCsv(header + '\n' + a + '\n' + b, config);
    expect(result.rows).toHaveLength(2);
    expect(result.rows.every(item => item.errors.length === 0 && item.record?.sku === '' && item.record.barcode === '')).toBe(true);
  });

  it('rejects malformed CSV, missing required headers, and oversized batches', () => {
    expect(parseProductImportCsv(`${header}\n"never closed`, config).error).toContain('not closed');
    expect(parseProductImportCsv('name,sku\nfish,1', config).error).toContain('Required columns');
    expect(parseProductImportCsv(`${header}\n${Array.from({ length: 101 }, (_, index) => row(`Fish ${index}`, `F-${index}`, '')).join('\n')}`, config).error).toContain('100 product rows');
  });

  it('validates remote duplicate-preview requests and an all-or-nothing import batch', () => {
    expect(productImportPreviewSchema.safeParse({ rows: [{ rowNumber: 2, sku: 'F-01', barcode: '' }] }).success).toBe(true);
    const valid = {
      importId: '7fd0c57b-42ed-43d0-a23b-e610db595f30', sourceFileName: 'products.csv', fileHash: 'a'.repeat(64),
      sourceRowCount: 1, skippedRowCount: 0, skippedRows: [], rows: [{ rowNumber: 2, recordId: 'a1068c56-d389-47e4-9f73-9d4d4b09054f', record: {
        name: 'Fish', sku: 'F-01', barcode: '', category: 'Fish', type: 'live_fish', unitId: 'each', cost: '2.00', retailPrice: '3.00', minimumStock: '1', trackStock: true
      } }]
    };
    expect(productImportRecordSchema.safeParse(valid).success).toBe(true);
    expect(productImportRecordSchema.safeParse({ ...valid, skippedRowCount: 1 }).success).toBe(false);
    expect(productImportRecordSchema.safeParse({ ...valid, rows: [valid.rows[0], { ...valid.rows[0], recordId: '66116f97-f148-481f-8e2b-2e5e837ed72a' }], sourceRowCount: 2 }).success).toBe(false);
  });
});
