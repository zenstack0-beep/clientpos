import { z } from 'zod';
import { productSchema } from './product';

export const productImportPreviewSchema = z.object({
  rows: z.array(z.object({
    rowNumber: z.number().int().positive().max(1_000_001),
    sku: z.string().trim().max(80).regex(/^[a-zA-Z0-9._-]*$/).optional().default(''),
    barcode: z.string().trim().max(80).optional().default('')
  }).strict()).min(1).max(100)
}).strict();

export const productImportRecordSchema = z.object({
  importId: z.string().uuid(),
  sourceFileName: z.string().trim().min(1).max(120),
  fileHash: z.string().regex(/^[a-f0-9]{64}$/i),
  sourceRowCount: z.number().int().min(1).max(100),
  skippedRowCount: z.number().int().min(0).max(100),
  skippedRows: z.array(z.object({ rowNumber: z.number().int().positive().max(1_000_001), reasons: z.array(z.string().trim().min(1).max(240)).min(1).max(20) }).strict()).max(100),
  rows: z.array(z.object({ rowNumber: z.number().int().positive().max(1_000_001), recordId: z.string().uuid(), record: productSchema }).strict()).max(100)
}).strict().superRefine((value, context) => {
  if (value.skippedRows.length !== value.skippedRowCount || value.rows.length + value.skippedRows.length !== value.sourceRowCount) context.addIssue({ code: 'custom', path: ['skippedRowCount'], message: 'Import counts do not match the source row count.' });
  if (!value.rows.length) context.addIssue({ code: 'custom', path: ['rows'], message: 'An import must contain at least one valid product.' });
  const recordIds = new Set<string>(), skus = new Set<string>(), barcodes = new Set<string>(), sourceRows = new Set<number>();
  for (const row of value.skippedRows) {
    if (sourceRows.has(row.rowNumber)) context.addIssue({ code: 'custom', path: ['skippedRows'], message: 'Source row numbers must be unique.' });
    sourceRows.add(row.rowNumber);
  }
  for (let index = 0; index < value.rows.length; index += 1) {
    const row = value.rows[index];
    const sku = row.record.sku.toLowerCase(), barcode = row.record.barcode || '';
    if (sourceRows.has(row.rowNumber)) context.addIssue({ code: 'custom', path: ['rows', index, 'rowNumber'], message: 'Source row numbers must be unique.' });
    sourceRows.add(row.rowNumber);
    if (recordIds.has(row.recordId)) context.addIssue({ code: 'custom', path: ['rows', index, 'recordId'], message: 'Product IDs must be unique.' });
    if (sku && skus.has(sku)) context.addIssue({ code: 'custom', path: ['rows', index, 'record', 'sku'], message: 'SKUs must be unique in one import.' });
    if (barcode && barcodes.has(barcode)) context.addIssue({ code: 'custom', path: ['rows', index, 'record', 'barcode'], message: 'Barcodes must be unique in one import.' });
    recordIds.add(row.recordId); if (sku) skus.add(sku); if (barcode) barcodes.add(barcode);
  }
});
