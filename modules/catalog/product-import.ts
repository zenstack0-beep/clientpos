import { productSkuKey } from '@/lib/catalog/product-codes';
import { isAllowedProductBrand, type ProductBrand } from '@/lib/catalog/product-brands';
import { isActiveProductType, type ProductTypeOption } from '@/lib/catalog/product-types';
import { Decimal128, type ClientSession, type Db } from 'mongodb';
import { decimal } from '@/lib/financial/decimal';
import type { z } from 'zod';
import type { productImportRecordSchema } from '@/lib/validation/product-import';

type ImportCommand = z.infer<typeof productImportRecordSchema>;
type Actor = { id: string; name: string };

function safeFileName(value: string) {
  return value.replace(/[\\/\u0000-\u001f]/g, '_').replace(/\s+/g, ' ').replace(/^\.+/, '').slice(0, 120) || 'products.csv';
}

export async function importProductsInTransaction(database: Db, session: ClientSession, actor: Actor, divisionId: string, command: ImportCommand) {
  const batches = database.collection<{ _id: string; createdByUserId: string; createdByName: string; sourceFileName: string; fileHash: string; sourceRowCount: number; createdProductIds: string[]; createdRows: Array<{ rowNumber: number; productId: string }>; skippedRows: ImportCommand['skippedRows']; createdProductCount: number; skippedRowCount: number; status: 'completed'; createdAt: Date }>('catalog_import_batches');
  const previous = await batches.findOne({ _id: command.importId }, { session });
  if (previous) {
    if (previous.createdByUserId !== actor.id || previous.fileHash !== command.fileHash) throw new Error('PRODUCT_IMPORT_ID_CONFLICT');
    return { importId: command.importId, createdProductIds: previous.createdProductIds, createdProductCount: previous.createdProductCount, skippedRowCount: previous.skippedRowCount, duplicate: true };
  }

  const config = await database.collection<{ _id: string; categories: string[]; inactiveCategories?: string[]; productTypes?: ProductTypeOption[]; productBrands?: ProductBrand[]; units: Array<{ id: string; precision: number }> }>('catalog_config').findOne({ _id: 'main' }, { session, projection: { categories: 1, inactiveCategories: 1, productTypes: 1, productBrands: 1, units: 1 } });
  if (!config) throw new Error('PRODUCT_IMPORT_CONFIGURATION_MISSING');
  const activeCategories = new Set(config.categories.filter(category => !config.inactiveCategories?.includes(category)));
  const units = new Map(config.units.map(unit => [unit.id, unit]));
  const supplierIds = [...new Set(command.rows.map(row => row.record.supplierId).filter((id): id is string => Boolean(id)))];
  const suppliers = supplierIds.length
    ? await database.collection<{ id: string; name: string }>('suppliers').find({ id: { $in: supplierIds }, active: true }, { session, projection: { _id: 0, id: 1, name: 1 } }).toArray()
    : [];
  const supplierNames = new Map(suppliers.map(supplier => [supplier.id, supplier.name]));
  const skuKeys = command.rows.map(row => row.record.sku.toLowerCase()).filter(Boolean);
  const barcodes = command.rows.map(row => row.record.barcode).filter(Boolean);
  const duplicateFilter: Record<string, unknown>[] = [{ skuNormalized: { $in: skuKeys } }];
  if (barcodes.length) duplicateFilter.push({ barcode: { $in: barcodes } });
  const duplicates = await database.collection<{ skuNormalized?: string; barcode?: string }>('products').find({ $or: duplicateFilter }, { session, projection: { _id: 0, skuNormalized: 1, barcode: 1 }, limit: 201 }).toArray();
  if (duplicates.length) throw new Error('PRODUCT_IMPORT_DUPLICATE');

  const now = new Date();
  const documents = command.rows.map(({ recordId, record }) => {
    const unit = units.get(record.unitId);
    if (!activeCategories.has(record.category) || !isActiveProductType(record.type, config) || !isAllowedProductBrand(record.brand, config) || !unit || decimal(record.minimumStock).decimalPlaces() > unit.precision) throw new Error('INVALID_PRODUCT_CONFIGURATION');
    if (record.supplierId && !supplierNames.has(record.supplierId)) throw new Error('INVALID_PRODUCT_SUPPLIER');
    if (decimal(record.retailPrice).lt(record.cost) || (record.wholesalePrice && decimal(record.wholesalePrice).isPositive() && decimal(record.wholesalePrice).lt(record.cost))) throw new Error('INVALID_PRODUCT_PRICING');
    const supplierName = record.supplierId ? supplierNames.get(record.supplierId) : undefined;
    return {
      id: recordId, name: record.name, sku: record.sku, skuNormalized: productSkuKey(record.sku, recordId),
      ...(record.barcode ? { barcode: record.barcode } : {}), description: record.description, brand: record.brand,
      ...(record.supplierId && supplierName ? { supplierId: record.supplierId, supplierName } : {}),
      category: record.category, type: record.type, unitId: record.unitId, cost: Decimal128.fromString(record.cost),
      retailPrice: Decimal128.fromString(record.retailPrice), ...(record.wholesalePrice ? { wholesalePrice: Decimal128.fromString(record.wholesalePrice) } : {}),
      minimumStock: Decimal128.fromString(record.minimumStock), trackStock: record.trackStock, active: true, revision: 1,
      createdBy: actor.id, createdAt: now, updatedAt: now, introducedByDivisionId: divisionId
    };
  });
  await database.collection('products').insertMany(documents, { session, ordered: true });
  const createdProductIds = documents.map(product => product.id);
  const createdRows = command.rows.map(row => ({ rowNumber: row.rowNumber, productId: row.recordId }));
  await batches.insertOne({
    _id: command.importId, createdByUserId: actor.id, createdByName: actor.name, sourceFileName: safeFileName(command.sourceFileName),
    fileHash: command.fileHash, sourceRowCount: command.sourceRowCount, createdProductCount: documents.length,
    skippedRowCount: command.skippedRowCount, createdProductIds, createdRows, skippedRows: command.skippedRows, status: 'completed', createdAt: now
  }, { session });
  return { importId: command.importId, createdProductIds, createdProductCount: documents.length, skippedRowCount: command.skippedRowCount, duplicate: false };
}
