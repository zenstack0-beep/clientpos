import { isAllowedProductBrand, type ProductBrand } from './product-brands';
import { isActiveProductType, type ProductTypeOption } from './product-types';
import { productSchema } from '@/lib/validation/product';
import { decimal } from '@/lib/financial/decimal';
import type { z } from 'zod';

export const PRODUCT_IMPORT_HEADERS = [
  'name', 'sku', 'barcode', 'description', 'brand', 'supplierName', 'category', 'type', 'unitId',
  'cost', 'retailPrice', 'wholesalePrice', 'minimumStock', 'trackStock'
] as const;

export type ProductImportRecord = z.infer<typeof productSchema>;
export type ProductImportPreviewRow = { rowNumber: number; record?: ProductImportRecord; errors: string[]; duplicateFields: string[] };
export type ProductImportConfig = { categories: string[]; productTypes?: ProductTypeOption[]; productBrands?: ProductBrand[]; units: Array<{ id: string; precision: number }>; suppliers: Array<{ id: string; name: string }> };

function parseCsvMatrix(source: string): { rows: string[][]; lineNumbers: number[]; error?: string } {
  const text = source.replace(/^\uFEFF/, '');
  const rows: string[][] = [];
  const lineNumbers: number[] = [];
  let row: string[] = [], field = '', quoted = false, closedQuote = false;
  let physicalLine = 1, rowStartLine = 1;
  for (let index = 0; index < text.length; index += 1) {
    const character = text[index];
    if (quoted) {
      if (character === '"' && text[index + 1] === '"') { field += '"'; index += 1; }
      else if (character === '"') { quoted = false; closedQuote = true; }
      else {
        field += character;
        if (character === '\r') {
          physicalLine += 1;
          if (text[index + 1] === '\n') { field += '\n'; index += 1; }
        } else if (character === '\n') physicalLine += 1;
      }
      continue;
    }
    if (character === '"') {
      if (field.length) return { rows: [], lineNumbers: [], error: 'A quote appears inside an unquoted CSV field.' };
      quoted = true;
    } else if (character === ',') {
      row.push(field); field = ''; closedQuote = false;
    } else if (character === '\n' || character === '\r') {
      row.push(field); field = ''; closedQuote = false;
      if (row.some(value => value.trim() !== '')) { rows.push(row); lineNumbers.push(rowStartLine); }
      row = [];
      if (character === '\r' && text[index + 1] === '\n') index += 1;
      physicalLine += 1;
      rowStartLine = physicalLine;
    } else if (closedQuote) {
      if (!/[\t ]/.test(character)) return { rows: [], lineNumbers: [], error: 'Only a comma or a new line can follow a closing quote.' };
    } else field += character;
  }
  if (quoted) return { rows: [], lineNumbers: [], error: 'A quoted CSV field is not closed.' };
  row.push(field);
  if (row.some(value => value.trim() !== '')) { rows.push(row); lineNumbers.push(rowStartLine); }
  return { rows, lineNumbers };
}

const requiredHeaders = ['name', 'category', 'type', 'unitid', 'cost', 'retailprice', 'minimumstock'];
const columnMap = new Map(PRODUCT_IMPORT_HEADERS.map(header => [header.toLowerCase(), header]));

export function buildProductImportTemplate() {
  return `\uFEFF${PRODUCT_IMPORT_HEADERS.join(',')}\r\n`;
}

export function parseProductImportCsv(source: string, config: ProductImportConfig): { rows: ProductImportPreviewRow[]; error?: string } {
  if (new TextEncoder().encode(source).byteLength > 1_000_000) return { rows: [], error: 'CSV files must be 1 MB or smaller.' };
  const matrix = parseCsvMatrix(source);
  if (matrix.error) return { rows: [], error: matrix.error };
  if (matrix.rows.length < 2) return { rows: [], error: 'Add a header row and at least one product row.' };
  if (matrix.rows.length - 1 > 100) return { rows: [], error: 'Import up to 100 product rows at a time.' };

  const headerKeys = matrix.rows[0].map(value => value.trim().toLowerCase());
  if (new Set(headerKeys).size !== headerKeys.length) return { rows: [], error: 'The CSV contains duplicate column headings.' };
  const unknownHeaders = headerKeys.filter(header => !columnMap.has(header));
  if (unknownHeaders.length) return { rows: [], error: `Unsupported CSV columns: ${unknownHeaders.join(', ')}.` };
  const missingHeaders = requiredHeaders.filter(header => !headerKeys.includes(header));
  if (missingHeaders.length) return { rows: [], error: `Required columns are missing: ${missingHeaders.join(', ')}.` };

  const activeCategories = new Set(config.categories);
  const rows: ProductImportPreviewRow[] = matrix.rows.slice(1).map((values, index) => {
    const rowNumber = matrix.lineNumbers[index + 1] || index + 2;
    const errors: string[] = [];
    if (values.length > headerKeys.length) errors.push('This row has more cells than the header.');
    const input: Record<string, string | boolean> = {};
    headerKeys.forEach((header, columnIndex) => {
      const key = columnMap.get(header)!;
      const value = values[columnIndex] ?? '';
      if (key === 'supplierName') {
        if (!value.trim()) return;
        const supplier = config.suppliers.find(option => option.name.trim().toLowerCase() === value.trim().toLowerCase());
        if (supplier) input.supplierId = supplier.id;
        else errors.push('Supplier name does not match an active supplier.');
      } else if (key === 'trackStock') {
        if (!value.trim()) return;
        const normalized = value.trim().toLowerCase();
        if (normalized === 'true' || normalized === 'false') input[key] = normalized === 'true';
        else errors.push('trackStock must be true or false.');
      } else if (value !== '') input[key] = value;
    });
    const parsed = productSchema.safeParse(input);
    if (!parsed.success) errors.push(...parsed.error.issues.map(issue => `${issue.path.join('.') || 'row'}: ${issue.message}`));
    if (!parsed.success) return { rowNumber, errors, duplicateFields: [] };

    const record = parsed.data;
    if (!isAllowedProductBrand(record.brand, config)) errors.push('Choose an active configured brand or leave brand blank.');
    if (!isActiveProductType(record.type, config)) errors.push('Choose an active configured product type.');
    if (!activeCategories.has(record.category)) errors.push('Choose an active configured category.');
    const unit = config.units.find(option => option.id === record.unitId);
    if (!unit) errors.push('Choose a configured unit.');
    else if (Number(record.minimumStock.split('.')[1]?.length || 0) > unit.precision) errors.push(`This unit supports at most ${unit.precision} decimal places for minimum stock.`);
    if (record.supplierId && !config.suppliers.some(supplier => supplier.id === record.supplierId)) errors.push('Choose an active supplier ID or leave supplierId blank.');
    if (decimal(record.retailPrice).lt(record.cost)) errors.push('Retail price cannot be below purchase cost.');
    if (record.wholesalePrice && decimal(record.wholesalePrice).isPositive() && decimal(record.wholesalePrice).lt(record.cost)) errors.push('Wholesale price cannot be below purchase cost.');
    return { rowNumber, record, errors, duplicateFields: [] };
  });

  const skuRows = new Map<string, ProductImportPreviewRow[]>(), barcodeRows = new Map<string, ProductImportPreviewRow[]>();
  for (const row of rows) if (row.record) {
    const skuKey = row.record.sku.toLowerCase();
    if (skuKey) skuRows.set(skuKey, [...(skuRows.get(skuKey) || []), row]);
    if (row.record.barcode) barcodeRows.set(row.record.barcode, [...(barcodeRows.get(row.record.barcode) || []), row]);
  }
  for (const group of skuRows.values()) if (group.length > 1) for (const row of group) {
    row.duplicateFields.push('sku'); row.errors.push('This SKU is repeated in the CSV.');
  }
  for (const group of barcodeRows.values()) if (group.length > 1) for (const row of group) {
    row.duplicateFields.push('barcode'); row.errors.push('This barcode is repeated in the CSV.');
  }
  return { rows };
}
