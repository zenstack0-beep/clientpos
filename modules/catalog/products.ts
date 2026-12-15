import { productSkuKey } from '@/lib/catalog/product-codes';
import { isAllowedProductBrand, type ProductBrand } from '@/lib/catalog/product-brands';
import { isActiveProductType, type ProductTypeOption } from '@/lib/catalog/product-types';
import { createHash, randomUUID } from 'node:crypto';
import { Decimal128, type ClientSession, type Db } from 'mongodb';
import { decimal, money } from '@/lib/financial/decimal';
import type { z } from 'zod';
import type { productUpdateCommandSchema } from '@/lib/validation/product';

type Command = z.infer<typeof productUpdateCommandSchema>;
export type ProductRecord = {
  id: string; name: string; sku: string; skuNormalized: string; barcode?: string; description?: string; brand?: string; supplierId?: string; supplierName?: string; category: string; type: string; unitId: string;
  cost: Decimal128; retailPrice: Decimal128; wholesalePrice?: Decimal128; minimumStock: Decimal128; trackStock: boolean; active: boolean; revision: number; updatedAt: Date;
};

const hash = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const asText = (value: unknown) => value && typeof value === 'object' && 'toString' in value ? String(value) : String(value ?? '');

export async function updateProductInTransaction(database: Db, session: ClientSession, actor: { id: string; name: string }, productId: string, command: Command) {
  const events = database.collection<Record<string, unknown> & { id: string; productId: string; payloadHash: string; createdByUserId: string }>('product_events');
  const digest = hash({ productId, command });
  const previousEvent = await events.findOne({ id: command.eventId }, { session });
  if (previousEvent) {
    if (previousEvent.createdByUserId !== actor.id || previousEvent.payloadHash !== digest) throw new Error('PRODUCT_EVENT_ID_CONFLICT');
    const current = await database.collection<ProductRecord>('products').findOne({ id: previousEvent.productId }, { session });
    if (!current) throw new Error('PRODUCT_NOT_FOUND');
    return { product: current, duplicate: true };
  }

  const products = database.collection<ProductRecord>('products');
  const product = await products.findOne({ id: productId }, { session });
  if (!product) throw new Error('PRODUCT_NOT_FOUND');
  if (product.revision !== command.expectedRevision) throw new Error('PRODUCT_REVISION_CONFLICT');

  const changes = command.changes;
  const config = await database.collection<{ _id: string; categories: string[]; inactiveCategories?: string[]; productTypes?: ProductTypeOption[]; productBrands?: ProductBrand[]; units: Array<{ id: string; precision: number }> }>('catalog_config')
    .findOne({ _id: 'main' }, { session, projection: { categories: 1, inactiveCategories: 1, productTypes: 1, productBrands: 1, units: 1 } });
  const activeCategories = config?.categories.filter(category => !config.inactiveCategories?.includes(category)) || [];
  if (changes.category !== undefined && changes.category !== product.category && !activeCategories.includes(changes.category)) throw new Error('PRODUCT_CATEGORY_UNAVAILABLE');
  if (changes.brand !== undefined && changes.brand !== (product.brand || '') && !isAllowedProductBrand(changes.brand, config)) throw new Error('PRODUCT_BRAND_UNAVAILABLE');
  if (changes.type !== undefined && changes.type !== product.type && !isActiveProductType(changes.type, config)) throw new Error('PRODUCT_TYPE_UNAVAILABLE');
  if (changes.minimumStock !== undefined && !decimal(changes.minimumStock).eq(asText(product.minimumStock))) {
    const unit = config?.units.find(row => row.id === product.unitId);
    if (!unit || decimal(changes.minimumStock).decimalPlaces() > unit.precision) throw new Error('PRODUCT_UNIT_PRECISION_INVALID');
  }

  const nextCost = decimal(asText(product.cost));
  const nextRetail = decimal(changes.retailPrice ?? asText(product.retailPrice));
  const nextWholesaleText = changes.wholesalePrice === null ? undefined : changes.wholesalePrice ?? (product.wholesalePrice ? asText(product.wholesalePrice) : undefined);
  if (changes.retailPrice !== undefined && nextRetail.lt(nextCost)) throw new Error('PRODUCT_PRICE_BELOW_COST');
  if (changes.wholesalePrice !== undefined && nextWholesaleText && decimal(nextWholesaleText).isPositive() && decimal(nextWholesaleText).lt(nextCost)) throw new Error('PRODUCT_PRICE_BELOW_COST');

  const set: Record<string, unknown> = { updatedAt: new Date() };
  const unset: Record<string, ''> = {};
  const changedFields: string[] = [];
  const scalarChanges: Array<[keyof Command['changes'], keyof ProductRecord]> = [
    ['name', 'name'], ['description', 'description'], ['brand', 'brand'], ['category', 'category'], ['type', 'type'], ['active', 'active']
  ];
  for (const [input, field] of scalarChanges) {
    const next = changes[input];
    if (next !== undefined && String(next) !== String(product[field] ?? '')) { set[field] = next; changedFields.push(String(input)); }
  }
  if (changes.minimumStock !== undefined && !decimal(changes.minimumStock).eq(asText(product.minimumStock))) {
    set.minimumStock = Decimal128.fromString(changes.minimumStock); changedFields.push('minimumStock');
  }
  if (changes.sku !== undefined && changes.sku !== product.sku) { set.sku = changes.sku; set.skuNormalized = productSkuKey(changes.sku, product.id); changedFields.push('sku'); }
  if (changes.barcode !== undefined && changes.barcode !== (product.barcode || '')) {
    if (changes.barcode) set.barcode = changes.barcode; else unset.barcode = '';
    changedFields.push('barcode');
  }
  if (changes.supplierId !== undefined && changes.supplierId !== product.supplierId) {
    if (changes.supplierId === null) {
      if (product.supplierId) {
        unset.supplierId = ''; unset.supplierName = ''; changedFields.push('supplierId');
      }
    } else {
      const supplier = await database.collection<{ id: string; name: string }>('suppliers').findOne({ id: changes.supplierId, active: true }, { session, projection: { _id: 0, id: 1, name: 1 } });
      if (!supplier) throw new Error('PRODUCT_SUPPLIER_UNAVAILABLE');
      set.supplierId = supplier.id; set.supplierName = supplier.name;
      changedFields.push('supplierId');
    }
  }
  const oldRetail = asText(product.retailPrice);
  const oldWholesale = product.wholesalePrice ? asText(product.wholesalePrice) : null;
  if (changes.retailPrice !== undefined && money(changes.retailPrice).toFixed(2) !== money(oldRetail).toFixed(2)) set.retailPrice = Decimal128.fromString(money(changes.retailPrice).toFixed(2));
  if (changes.wholesalePrice !== undefined) {
    if (changes.wholesalePrice === null) unset.wholesalePrice = '';
    else set.wholesalePrice = Decimal128.fromString(money(changes.wholesalePrice).toFixed(2));
    if (changes.wholesalePrice === null ? oldWholesale !== null : money(String(changes.wholesalePrice)).toFixed(2) !== (oldWholesale ? money(oldWholesale).toFixed(2) : '')) changedFields.push('wholesalePrice');
  }
  if (changes.retailPrice !== undefined && money(changes.retailPrice).toFixed(2) !== money(oldRetail).toFixed(2) && !changedFields.includes('retailPrice')) changedFields.push('retailPrice');
  if (!changedFields.length) throw new Error('PRODUCT_NO_CHANGE');

  const nextWholesale = unset.wholesalePrice ? null : set.wholesalePrice ? asText(set.wholesalePrice) : oldWholesale;
  if (changedFields.includes('retailPrice') || changedFields.includes('wholesalePrice')) {
    await database.collection('product_price_history').insertOne({
      id: randomUUID(), productId: product.id, changedByUserId: actor.id, changedByName: actor.name,
      oldRetailPrice: Decimal128.fromString(money(oldRetail).toFixed(2)), newRetailPrice: Decimal128.fromString(money(asText(set.retailPrice || product.retailPrice)).toFixed(2)),
      oldWholesalePrice: oldWholesale ? Decimal128.fromString(money(oldWholesale).toFixed(2)) : null,
      newWholesalePrice: nextWholesale ? Decimal128.fromString(money(nextWholesale).toFixed(2)) : null,
      occurredAt: new Date(), createdAt: new Date()
    }, { session });
  }

  const result = await products.updateOne({ id: product.id, revision: command.expectedRevision }, { $set: set, ...(Object.keys(unset).length ? { $unset: unset } : {}), $inc: { revision: 1 } }, { session });
  if (result.matchedCount !== 1) throw new Error('PRODUCT_REVISION_CONFLICT');
  await events.insertOne({
    id: command.eventId, productId: product.id, eventType: changedFields.includes('active') ? (changes.active ? 'activated' : 'deactivated') : 'updated',
    createdByUserId: actor.id, changedByUserId: actor.id, changedByName: actor.name, changedFields, payloadHash: digest, occurredAt: new Date(), createdAt: new Date()
  }, { session });
  const updated = await products.findOne({ id: product.id }, { session });
  if (!updated) throw new Error('PRODUCT_NOT_FOUND');
  return { product: updated, duplicate: false };
}

export function publicProductRecord(product: ProductRecord, canViewPrices: boolean, canViewSupplier = false) {
  return {
    id: product.id, name: product.name, sku: product.sku, ...(product.barcode ? { barcode: product.barcode } : {}),
    description: product.description || '', brand: product.brand || '', ...(canViewSupplier && product.supplierId ? { supplierId: product.supplierId, supplierName: product.supplierName || '' } : {}), category: product.category, type: product.type, unitId: product.unitId,
    retailPrice: asText(product.retailPrice), ...(canViewPrices && product.wholesalePrice ? { wholesalePrice: asText(product.wholesalePrice) } : {}),
    ...(canViewPrices ? { cost: asText(product.cost) } : {}), minimumStock: asText(product.minimumStock), trackStock: product.trackStock,
    active: product.active, revision: product.revision, updatedAt: product.updatedAt.toISOString()
  };
}
