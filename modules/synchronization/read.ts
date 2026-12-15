import type { Db, Document } from 'mongodb';
import { hasPermission, type Permission } from '@/lib/auth/permissions';

export type SyncReader = { id: string; role: string };
export type SyncEntity = { collection: string; id: string; divisionId: string; revision: number; updatedAt: number; data: Record<string, unknown> };
export type SyncReadPolicy = {
  collection: string;
  permission: Permission;
  filter?: Document;
  project: (document: Document, reader: SyncReader) => Record<string, unknown> | null;
};

const divisionScope: Record<string, string[]> = {
  owner: ['aquarium-shop', 'fish-farm', 'aquarium-service'],
  manager: ['aquarium-shop', 'fish-farm', 'aquarium-service'],
  cashier: ['aquarium-shop'],
  farm_operator: ['fish-farm'],
  service_technician: ['aquarium-service'],
  accountant: []
};

function value(document: Document, key: string): unknown {
  const current = document[key];
  if (current === null || current === undefined) return current;
  if (current instanceof Date) return current.toISOString();
  if (typeof current === 'object' && '_bsontype' in current && current._bsontype === 'Decimal128') return current.toString();
  if (Array.isArray(current)) return current.map(item => item && typeof item === 'object' ? normalize(item as Document) : item instanceof Date ? item.toISOString() : item?.toString?.() ?? item);
  if (typeof current === 'object') return normalize(current as Document);
  return current;
}

function normalize(document: Document): Record<string, unknown> {
  const result: Record<string, unknown> = {};
  for (const [key, item] of Object.entries(document)) {
    if (key === '_id' || key === 'hash' || key === 'payloadHash') continue;
    result[key] = item instanceof Date ? item.toISOString() : item && typeof item === 'object' && !Array.isArray(item) && '_bsontype' in item && item._bsontype === 'Decimal128' ? item.toString() : Array.isArray(item) ? item.map(child => child instanceof Date ? child.toISOString() : child && typeof child === 'object' && '_bsontype' in child && child._bsontype === 'Decimal128' ? child.toString() : child && typeof child === 'object' ? normalize(child as Document) : child) : item && typeof item === 'object' ? normalize(item as Document) : item;
  }
  return result;
}

const selected = (document: Document, keys: string[]) => Object.fromEntries(keys.filter(key => document[key] !== undefined).map(key => [key, value(document, key)]));
const asId = (document: Document) => typeof document.id === 'string' ? document.id : typeof document._id === 'string' ? document._id : document._id?.toString?.() || '';
const asDivision = (document: Document) => typeof document.divisionId === 'string' ? document.divisionId : '';
const selectedDivisions = (reader: SyncReader) => divisionScope[reader.role] || [];

function policies(reader: SyncReader, inventoryLocationIds: string[]): SyncReadPolicy[] {
  const result: SyncReadPolicy[] = [];
  const add = (policy: SyncReadPolicy) => { if (hasPermission(reader.role, policy.permission)) result.push(policy); };

  add({ collection: 'business_config', permission: 'business.read', filter: { _id: 'main' }, project: document => document._id === 'main' ? selected(document, ['name', 'settings', 'revision', 'updatedAt']) : null });
  add({ collection: 'divisions', permission: 'business.read', filter: { active: true }, project: document => selected(document, ['id', 'name', 'description', 'active']) });
  add({ collection: 'catalog_config', permission: 'products.read', filter: { _id: 'main' }, project: document => document._id === 'main' ? selected(document, ['categories', 'inactiveCategories', 'productTypes', 'productBrands', 'revision', 'units']) : null });
  add({ collection: 'products', permission: 'products.read', project: (document, actor) => {
    const fields = ['id', 'name', 'sku', 'barcode', 'description', 'brand', 'category', 'type', 'unitId', 'retailPrice', 'minimumStock', 'trackStock', 'active', 'revision', 'createdAt', 'updatedAt'];
    if (hasPermission(actor.role, 'suppliers.manage')) fields.push('supplierId', 'supplierName');
    if (hasPermission(actor.role, 'accounting.read')) fields.push('cost');
    if (hasPermission(actor.role, 'accounting.read') || hasPermission(actor.role, 'sales.create')) fields.push('wholesalePrice');
    return selected(document, fields);
  } });
  add({ collection: 'customers', permission: 'customers.read', project: (document, actor) => {
    const fields = ['id', 'name', 'phone', 'type', 'active', 'revision', 'createdAt', 'updatedAt'];
    if (hasPermission(actor.role, 'accounting.read')) fields.push('email', 'address', 'creditLimit');
    return selected(document, fields);
  } });
  add({ collection: 'suppliers', permission: 'suppliers.manage', filter: { active: true }, project: document => selected(document, ['id', 'name', 'companyName', 'phone', 'email', 'address', 'active', 'createdAt', 'updatedAt']) });
  add({ collection: 'sales', permission: 'sales.read.own', filter: hasPermission(reader.role, 'sales.read.all') ? {} : { createdByUserId: reader.id }, project: (document, actor) => {
    if (!hasPermission(actor.role, 'sales.read.all') && document.createdByUserId !== actor.id) return null;
    return selected(document, ['id', 'invoiceNumber', 'divisionId', 'locationId', 'customerName', 'totalAmount', 'paidAmount', 'dueAmount', 'createdByUserId', 'occurredAt', 'createdAt', 'updatedAt', 'status', 'void', 'reversal', 'revision']);
  } });
  add({ collection: 'purchases', permission: 'purchases.manage', project: document => selected(document, ['id', 'purchaseNumber', 'supplierInvoiceNumber', 'supplierName', 'divisionId', 'locationId', 'totalAmount', 'paidAmount', 'dueAmount', 'occurredAt', 'createdAt', 'status', 'revision']) });
  add({ collection: 'purchase_returns', permission: 'purchases.manage', project: document => selected(document, ['id', 'purchaseId', 'returnNumber', 'divisionId', 'locationId', 'supplierId', 'supplierName', 'refundMethod', 'refundStatus', 'refundAmount', 'occurredAt', 'createdAt', 'status', 'revision']) });

  if (hasPermission(reader.role, 'inventory.read')) {
    const scope = selectedDivisions(reader);
    add({ collection: 'inventory_locations', permission: 'inventory.read', filter: { divisionIds: { $in: scope } }, project: (document, actor) => {
      const divisionIds = Array.isArray(document.divisionIds) ? document.divisionIds.map(String) : [];
      if (actor.role !== 'owner' && actor.role !== 'manager' && (divisionIds.length !== 1 || !scope.includes(divisionIds[0]))) return null;
      return selected(document, ['id', 'name', 'divisionIds', 'active', 'revision', 'updatedAt']);
    } });
    if (inventoryLocationIds.length) add({ collection: 'stock_balances', permission: 'inventory.read', filter: { locationId: { $in: inventoryLocationIds } }, project: document => inventoryLocationIds.includes(String(document.locationId || '')) ? selected(document, ['productId', 'locationId', 'onHand', 'reserved', 'offlineAllocated', 'weightedAverageCost', 'stockValue', 'revision', 'updatedAt']) : null });
  }
  add({ collection: 'inventory_transfers', permission: 'inventory.transfer', filter: { divisionId: { $in: selectedDivisions(reader) } }, project: (document, actor) => selectedDivisions(actor).includes(String(document.divisionId || '')) ? selected(document, ['id', 'transferNumber', 'batchNumber', 'divisionId', 'sourceLocationId', 'sourceLocationName', 'destinationLocationId', 'destinationLocationName', 'productId', 'productName', 'sku', 'unitId', 'quantity', 'unitCost', 'totalCost', 'status', 'originMode', 'occurredAt', 'createdAt', 'revision']) : null });
  add({ collection: 'inventory_adjustments', permission: 'inventory.adjust', filter: { divisionId: { $in: selectedDivisions(reader) } }, project: (document, actor) => selectedDivisions(actor).includes(String(document.divisionId || '')) ? selected(document, ['id', 'adjustmentNumber', 'divisionId', 'locationId', 'locationName', 'productId', 'productName', 'sku', 'unitId', 'quantityDelta', 'unitCost', 'totalCost', 'reason', 'notes', 'status', 'originMode', 'occurredAt', 'createdAt', 'revision']) : null });
  add({ collection: 'fish_batches', permission: 'farm.manage', filter: { divisionId: 'fish-farm' }, project: document => document.divisionId === 'fish-farm' ? selected(document, ['id', 'divisionId', 'batchCode', 'species', 'tankId', 'tankLabel', 'producedQuantity', 'remainingQuantity', 'costingStatus', 'status', 'occurredAt', 'createdAt', 'revision']) : null });
  add({ collection: 'farm_events', permission: 'farm.manage', filter: { divisionId: 'fish-farm' }, project: document => document.divisionId === 'fish-farm' ? selected(document, ['id', 'divisionId', 'type', 'batchId', 'tankId', 'quantity', 'reason', 'notes', 'occurredAt', 'createdAt', 'revision']) : null });
  add({ collection: 'farm_tanks', permission: 'farm.manage', filter: { divisionId: 'fish-farm' }, project: document => document.divisionId === 'fish-farm' ? selected(document, ['id', 'divisionId', 'name', 'type', 'capacityLitres', 'currentFishCount', 'status', 'location', 'notes', 'occurredAt', 'createdAt', 'updatedAt', 'revision']) : null });
  add({ collection: 'farm_tank_events', permission: 'farm.manage', filter: { divisionId: 'fish-farm' }, project: document => document.divisionId === 'fish-farm' ? selected(document, ['id', 'divisionId', 'tankId', 'type', 'tankName', 'tankType', 'capacityLitres', 'previousStatus', 'status', 'location', 'notes', 'occurredAt', 'createdAt']) : null });
  add({ collection: 'service_jobs', permission: 'service.manage', filter: reader.role === 'service_technician' ? { divisionId: 'aquarium-service', assignedTechnicianId: reader.id } : { divisionId: 'aquarium-service' }, project: (document, actor) => {
    if (document.divisionId !== 'aquarium-service' || (actor.role === 'service_technician' && document.assignedTechnicianId !== actor.id)) return null;
    const fields = ['id', 'jobNumber', 'divisionId', 'customerId', 'customerName', 'customerPhone', 'serviceLocationId', 'serviceLocationName', 'serviceAddress', 'serviceType', 'scheduledAt', 'assignedTechnicianId', 'assignedTechnicianName', 'description', 'checklist', 'status', 'latestNote', 'latestNoteAt', 'customerAcknowledgement', 'originMode', 'revision', 'createdAt', 'updatedAt'];
    if (hasPermission(actor.role, 'accounting.read')) fields.push('materialCostTotal');
    return selected(document, fields);
  } });
  add({ collection: 'service_material_issues', permission: 'accounting.read', filter: { divisionId: 'aquarium-service' }, project: document => document.divisionId === 'aquarium-service' ? selected(document, ['id', 'jobId', 'jobNumber', 'divisionId', 'locationId', 'productId', 'productName', 'sku', 'unitId', 'unitName', 'quantity', 'usageKind', 'unitCost', 'totalCost', 'status', 'originMode', 'occurredAt', 'createdAt']) : null });
  add({ collection: 'service_job_events', permission: 'service.manage', filter: reader.role === 'service_technician' ? { divisionId: 'aquarium-service', $or: [{ assignedTechnicianId: reader.id }, { revokedTechnicianId: reader.id }] } : { divisionId: 'aquarium-service' }, project: (document, actor) => actor.role === 'service_technician' ? null : document.divisionId === 'aquarium-service' ? selected(document, ['id', 'jobId', 'divisionId', 'eventType', 'actorId', 'actorName', 'assignedTechnicianId', 'status', 'changedFields', 'summary', 'note', 'originMode', 'occurredAt', 'createdAt']) : null });
  add({ collection: 'customer_payments', permission: 'accounting.read', project: document => selected(document, ['id', 'customerId', 'divisionId', 'receiptNumber', 'amount', 'method', 'status', 'occurredAt', 'createdAt', 'revision']) });
  add({ collection: 'supplier_payments', permission: 'accounting.read', project: document => selected(document, ['id', 'supplierId', 'divisionId', 'receiptNumber', 'amount', 'method', 'status', 'occurredAt', 'createdAt', 'revision']) });
  add({ collection: 'customer_balances', permission: 'accounting.read', project: document => selected(document, ['customerId', 'balance', 'advance', 'updatedAt', 'revision']) });
  add({ collection: 'supplier_balances', permission: 'accounting.read', project: document => selected(document, ['supplierId', 'balance', 'advance', 'updatedAt', 'revision']) });
  return result;
}

export async function getSyncReadPlan(database: Db, reader: SyncReader): Promise<SyncReadPolicy[]> {
  const scope = selectedDivisions(reader);
  let locationIds: string[] = [];
  if (hasPermission(reader.role, 'inventory.read') && scope.length) {
    const rows = await database.collection<{ id: string; divisionIds: string[] }>('inventory_locations')
      .find({ active: true, divisionIds: { $in: scope } }, { projection: { _id: 0, id: 1, divisionIds: 1 } }).toArray();
    locationIds = rows.filter(row => reader.role === 'owner' || reader.role === 'manager' || (row.divisionIds?.length === 1 && scope.includes(String(row.divisionIds[0])))).map(row => String(row.id));
  }
  return policies(reader, locationIds);
}

function stableRevision(document: Document, fallback: number): number {
  if (typeof document.revision === 'number' && Number.isFinite(document.revision)) return document.revision;
  const date = document.updatedAt instanceof Date ? document.updatedAt : document.createdAt instanceof Date ? document.createdAt : null;
  return date ? date.getTime() : fallback;
}

export function projectSyncEntity(policy: SyncReadPolicy, document: Document, reader: SyncReader, fallbackRevision: number): SyncEntity | null {
  const data = policy.project(document, reader);
  if (policy.collection === 'service_job_events' && reader.role === 'service_technician' && document.revokedTechnicianId === reader.id && typeof document.jobId === 'string') {
    return { collection: 'service_jobs', id: document.jobId, divisionId: 'aquarium-service', revision: fallbackRevision, updatedAt: fallbackRevision, data: { id: document.jobId, deleted: true } };
  }
  const id = asId(document);
  if (!data || !id) return null;
  const entityId = policy.collection === 'stock_balances' ? `${String(document.productId || '')}|${String(document.locationId || '')}` : policy.collection === 'catalog_config' || policy.collection === 'business_config' ? 'main' : id;
  if (!entityId || entityId === '|') return null;
  return {
    collection: policy.collection,
    id: entityId,
    divisionId: asDivision(document),
    revision: stableRevision(document, fallbackRevision),
    updatedAt: fallbackRevision,
    data: normalize(data)
  };
}

export function parseSyncReader(user: { id: string; role: string }): SyncReader {
  return { id: user.id, role: user.role };
}
