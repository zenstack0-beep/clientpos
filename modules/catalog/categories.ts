import { createHash } from 'node:crypto';
import type { ClientSession, Db } from 'mongodb';
import { legacyProductBrands, type ProductBrand } from '@/lib/catalog/product-brands';
import type { z } from 'zod';
import { configuredProductTypes, type ProductTypeOption } from '@/lib/catalog/product-types';
import type { catalogCategoryCommandSchema } from '@/lib/validation/product';

type Command = z.infer<typeof catalogCategoryCommandSchema>;
export type CatalogConfigRecord = { _id: string; categories: string[]; inactiveCategories?: string[]; productTypes?: ProductTypeOption[]; productBrands?: ProductBrand[]; revision?: number; updatedAt?: Date };
type CategoryEvent = { id: string; configId: string; action: Command['action']; category: string; label?: string; kind?: Command['kind']; oldRevision: number; newRevision: number; changedByUserId: string; changedByName: string; payloadHash: string; occurredAt: Date; createdAt: Date };

const hash = (command: Command) => createHash('sha256').update(JSON.stringify(command)).digest('hex');

export async function updateCatalogCategoryInTransaction(database: Db, session: ClientSession, actor: { id: string; name: string }, command: Command) {
  const configs = database.collection<CatalogConfigRecord>('catalog_config');
  const events = database.collection<CategoryEvent>('catalog_config_events');
  const payloadHash = hash(command);
  const previousEvent = await events.findOne({ id: command.eventId }, { session });
  if (previousEvent) {
    if (previousEvent.changedByUserId !== actor.id || previousEvent.payloadHash !== payloadHash) throw new Error('CATALOG_CATEGORY_EVENT_ID_CONFLICT');
    const current = await configs.findOne({ _id: 'main' }, { session });
    if (!current) throw new Error('CATALOG_CONFIG_NOT_FOUND');
    return { config: current, duplicate: true };
  }

  const current = await configs.findOne({ _id: 'main' }, { session });
  if (!current) throw new Error('CATALOG_CONFIG_NOT_FOUND');
  const revision = Number.isInteger(current.revision) && (current.revision || 0) > 0 ? current.revision! : 1;
  if (command.expectedRevision !== revision) throw new Error('CATALOG_CATEGORY_REVISION_CONFLICT');
  const categories = [...(current.categories || [])];
  const inactiveCategories = [...(current.inactiveCategories || [])];
  const matchingCategory = categories.find(category => category.toLowerCase() === command.category.toLowerCase());

  const productTypes = configuredProductTypes(current).map(row => ({ ...row }));
  let productBrands = current.productBrands;
  let renamedBrand: string | undefined;
  if (command.kind === 'brand') {
    const products = database.collection('products');
    const options = (productBrands ?? legacyProductBrands(await products.distinct('brand', { brand: { $type: 'string', $ne: '' } }, { session }))).map(row => ({ ...row }));
    const target = options.find(row => row.id === command.category);
    if (command.label && options.some(row => row !== target && row.label.toLowerCase() === command.label!.toLowerCase())) throw new Error('CATALOG_CATEGORY_EXISTS');
    if (command.action === 'create') {
      if (target) throw new Error('CATALOG_CATEGORY_EXISTS');
      if (options.length >= 500) throw new Error('CATALOG_LIMIT');
      options.push({ id: command.category, label: command.label! });
    } else {
      if (!target) throw new Error('CATALOG_CATEGORY_NOT_FOUND');
      if (command.action === 'rename') { renamedBrand = target.label; target.label = command.label!; }
      else target.inactive = command.action === 'deactivate';
    }
    productBrands = options;
  } else if (command.kind === 'type') {
    const target = productTypes.find(row => row.id === command.category);
    if (command.label && productTypes.some(row => row !== target && row.label.toLowerCase() === command.label!.toLowerCase())) throw new Error('CATALOG_CATEGORY_EXISTS');
    if (command.action === 'create') {
      if (target) throw new Error('CATALOG_CATEGORY_EXISTS');
      if (productTypes.length >= 200) throw new Error('CATALOG_LIMIT');
      productTypes.push({ id: command.category, label: command.label! });
    } else {
      if (!target) throw new Error('CATALOG_CATEGORY_NOT_FOUND');
      if (command.action === 'rename') target.label = command.label!;
      else target.inactive = command.action === 'deactivate';
    }
  } else if (command.action === 'rename') {
    if (!matchingCategory) throw new Error('CATALOG_CATEGORY_NOT_FOUND');
    const label = command.label!;
    if (categories.some(row => row !== matchingCategory && row.toLowerCase() === label.toLowerCase())) throw new Error('CATALOG_CATEGORY_EXISTS');
    if (matchingCategory === label) throw new Error('CATALOG_CATEGORY_NO_CHANGE');
    categories[categories.indexOf(matchingCategory)] = label;
    const inactiveIndex = inactiveCategories.indexOf(matchingCategory);
    if (inactiveIndex >= 0) inactiveCategories[inactiveIndex] = label;
  } else if (command.action === 'create') {
    if (matchingCategory) throw new Error('CATALOG_CATEGORY_EXISTS');
    categories.push(command.category);
  } else {
    if (!matchingCategory) throw new Error('CATALOG_CATEGORY_NOT_FOUND');
    const index = inactiveCategories.findIndex(category => category.toLowerCase() === matchingCategory.toLowerCase());
    if (command.action === 'deactivate') {
      if (index >= 0) throw new Error('CATALOG_CATEGORY_NO_CHANGE');
      inactiveCategories.push(matchingCategory);
    } else {
      if (index < 0) throw new Error('CATALOG_CATEGORY_NO_CHANGE');
      inactiveCategories.splice(index, 1);
    }
  }

  const nextRevision = revision + 1;
  const revisionFilter = current.revision === undefined ? { _id: 'main', revision: { $exists: false } } : { _id: 'main', revision };
  const updated = await configs.updateOne(revisionFilter, { $set: { categories, inactiveCategories, ...(command.kind === 'type' ? { productTypes } : {}), ...(command.kind === 'brand' ? { productBrands } : {}), revision: nextRevision, updatedAt: new Date() } }, { session });
  if (updated.matchedCount !== 1) throw new Error('CATALOG_CATEGORY_REVISION_CONFLICT');
  if (renamedBrand && renamedBrand !== command.label) {
    await database.collection('products').updateMany({ brand: renamedBrand }, { $set: { brand: command.label, updatedAt: new Date() }, $inc: { revision: 1 } }, { session });
  }
  if ((!command.kind || command.kind === 'category') && command.action === 'rename') {
    await database.collection('products').updateMany({ category: matchingCategory }, { $set: { category: command.label, updatedAt: new Date() }, $inc: { revision: 1 } }, { session });
  }
  await events.insertOne({
    id: command.eventId, configId: 'main', action: command.action, category: matchingCategory || command.category,
    ...(command.kind ? { kind: command.kind } : {}), ...(command.label ? { label: command.label } : {}),
    oldRevision: revision, newRevision: nextRevision, changedByUserId: actor.id, changedByName: actor.name,
    payloadHash, occurredAt: new Date(), createdAt: new Date()
  }, { session });
  const config = await configs.findOne({ _id: 'main' }, { session });
  if (!config) throw new Error('CATALOG_CONFIG_NOT_FOUND');
  return { config, duplicate: false };
}
