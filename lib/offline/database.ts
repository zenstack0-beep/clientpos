'use client';

import Dexie, { type Table } from 'dexie';

export type OperationKind =
  | 'sale.create' | 'sale.return' | 'purchase.create' | 'purchase.return'
  | 'customer.payment' | 'supplier.payment' | 'expense.create'
  | 'inventory.adjust' | 'inventory.transfer' | 'inventory.consume'
  | 'farm.production' | 'farm.mortality' | 'farm.tank.create' | 'farm.sale'
  | 'service.job' | 'service.invoice' | 'customer.create' | 'product.upsert' | 'product.update' | 'product.import' | 'business.settings';

export type CachedEntity = {
  userId: string;
  collection: string;
  id: string;
  divisionId: string;
  encryptedData: EncryptedPayload;
  serverRevision: number;
  updatedAt: number;
};

export type LegacyCachedEntity = Omit<CachedEntity, 'userId'>;

export type PendingOperation = {
  operationId: string;
  createdByUserId: string;
  schemaVersion: 1;
  kind: OperationKind;
  divisionId: string;
  encryptedPayload: EncryptedPayload;
  createdAt: number;
  status: 'pending' | 'syncing' | 'conflict' | 'rejected';
  attempts: number;
  nextAttemptAt?: number;
  syncStartedAt?: number;
  lastError?: string;
};

export type EncryptedPayload = { iv: string; ciphertext: string };
export type DeviceKey = { id: 'offline-data-key'; key: CryptoKey; createdAt: number };

export type SyncMetadata = { key: string; value: string | number | boolean | object; updatedAt: number };
export type RemoteSyncEntity = { collection: string; id: string; divisionId: string; revision: number; updatedAt: number; data: Record<string, unknown> };

class BlueWaterLocalDatabase extends Dexie {
  entities!: Table<LegacyCachedEntity, [string, string]>;
  scopedEntities!: Table<CachedEntity, [string, string, string]>;
  outbox!: Table<PendingOperation, string>;
  metadata!: Table<SyncMetadata, string>;
  deviceKeys!: Table<DeviceKey, string>;

  constructor() {
    super('blue-water-aquarium');
    this.version(1).stores({
      entities: '&[collection+id],collection,divisionId,updatedAt',
      outbox: '&operationId,kind,divisionId,status,createdAt,[status+createdAt]',
      metadata: '&key,updatedAt',
      deviceKeys: '&id,createdAt'
    });
    this.version(2).stores({
      entities: '&[collection+id],collection,divisionId,updatedAt',
      scopedEntities: '&[userId+collection+id],userId,[userId+collection],collection,divisionId,updatedAt',
      outbox: '&operationId,createdByUserId,kind,divisionId,status,createdAt,[status+createdAt],[createdByUserId+status+createdAt]',
      metadata: '&key,updatedAt',
      deviceKeys: '&id,createdAt'
    });
  }
}

let localDatabase: BlueWaterLocalDatabase | undefined;
export function getLocalDatabase(): BlueWaterLocalDatabase {
  if (typeof window === 'undefined') throw new Error('Local business storage is only available in the browser.');
  return localDatabase ??= new BlueWaterLocalDatabase();
}

const userPreparation = new Map<string, Promise<void>>();

export function projectionTargets(kind: OperationKind, payload: Record<string, unknown>): Array<{ collection: string; id: string }> {
  const recordId = typeof payload.recordId === 'string' ? payload.recordId : '';
  const target: Record<OperationKind, string> = {
    'customer.create': 'customers', 'product.upsert': 'products', 'product.update': 'products', 'product.import': 'products', 'sale.create': 'sales', 'sale.return': 'sale_returns',
    'purchase.create': 'purchases', 'purchase.return': 'purchase_returns', 'customer.payment': 'customer_payments',
    'supplier.payment': 'supplier_payments', 'expense.create': 'expenses', 'inventory.adjust': 'inventory_adjustments',
    'inventory.transfer': 'inventory_transfers', 'inventory.consume': 'service_material_issues', 'farm.production': 'fish_batches',
    'farm.mortality': 'farm_events', 'farm.tank.create': 'farm_tanks', 'farm.sale': 'farm_sales', 'service.job': 'service_jobs', 'service.invoice': 'service_invoices', 'business.settings': 'business_config'
  };
  if (kind === 'business.settings') return [{ collection: 'business_config', id: 'main' }];
  if (kind === 'product.import') {
    const record = payload.record && typeof payload.record === 'object' ? payload.record as Record<string, unknown> : null;
    const rows = Array.isArray(record?.rows) ? record.rows as Array<Record<string, unknown>> : [];
    return rows.flatMap(row => typeof row.recordId === 'string' ? [{ collection: 'products', id: row.recordId }] : []);
  }
  const result = recordId ? [{ collection: target[kind], id: recordId }] : [];
  const record = payload.record && typeof payload.record === 'object' ? payload.record as Record<string, unknown> : null;
  if (kind === 'farm.mortality' && typeof record?.batchId === 'string') result.push({ collection: 'fish_batches', id: record.batchId });
  if ((kind === 'farm.production' || kind === 'farm.mortality') && typeof record?.tankId === 'string') result.push({ collection: 'farm_tanks', id: record.tankId });
  if (kind === 'farm.tank.create' && typeof record?.eventId === 'string') result.push({ collection: 'farm_tank_events', id: record.eventId });
  if (kind === 'service.job' && typeof record?.eventId === 'string') result.push({ collection: 'service_job_events', id: record.eventId });
  return result;
}

export async function prepareLocalData(userId: string): Promise<void> {
  if (!userId) throw new Error('An authenticated user is required for local business data.');
  const current = userPreparation.get(userId);
  if (current) return current;
  const task = (async () => {
    const database = getLocalDatabase();
    await database.open();
    const marker = `legacy-cache-migrated:${userId}`;
    if (await database.metadata.get(marker)) return;
    const [legacy, operations] = await Promise.all([
      database.entities.toArray(),
      database.outbox.where('createdByUserId').equals(userId).toArray()
    ]);
    const ownership = new Set<string>();
    for (const operation of operations) {
      const payload = await decryptLegacyOperation(operation.encryptedPayload);
      for (const target of projectionTargets(operation.kind, payload)) ownership.add(`${target.collection}\u0000${target.id}`);
    }
    const owned = legacy.filter(entity => ownership.has(`${entity.collection}\u0000${entity.id}`)).map(entity => ({ ...entity, userId }));
    await database.transaction('rw', database.scopedEntities, database.metadata, async () => {
      if (owned.length) await database.scopedEntities.bulkPut(owned);
      await database.metadata.put({ key: marker, value: true, updatedAt: Date.now() });
    });
  })();
  userPreparation.set(userId, task);
  try { await task; } catch (error) { userPreparation.delete(userId); throw error; }
}

async function decryptLegacyOperation(payload: EncryptedPayload): Promise<Record<string, unknown>> {
  const { decryptPayload } = await import('./crypto');
  return decryptPayload<Record<string, unknown>>(payload);
}

const syncMetadataKey = (userId: string, name: string) => `sync:${userId}:${name}`;

export async function prepareUserSync(userId: string, role: string): Promise<void> {
  await prepareLocalData(userId);
  const database = getLocalDatabase();
  const roleKey = syncMetadataKey(userId, 'role');
  const previous = await database.metadata.get(roleKey);
  if (previous && previous.value !== role) {
    const bootstrapKey = syncMetadataKey(userId, 'bootstrap-cursor');
    const pullKey = syncMetadataKey(userId, 'pull-cursor');
    await database.transaction('rw', database.scopedEntities, database.metadata, async () => {
      await database.scopedEntities.where('userId').equals(userId).delete();
      await database.metadata.bulkDelete([bootstrapKey, pullKey]);
      await database.metadata.put({ key: roleKey, value: role, updatedAt: Date.now() });
    });
  } else if (!previous) {
    await database.transaction('rw', database.scopedEntities, database.metadata, async () => {
      await database.scopedEntities.where('userId').equals(userId).delete();
      await database.metadata.put({ key: roleKey, value: role, updatedAt: Date.now() });
    });
  }
}

export async function clearRemoteSyncCache(userId: string): Promise<void> {
  const database = getLocalDatabase();
  const rows = await database.scopedEntities.where('userId').equals(userId).toArray();
  const remoteKeys = rows.filter(row => row.serverRevision > 0).map(row => [row.userId, row.collection, row.id] as [string, string, string]);
  await database.transaction('rw', database.scopedEntities, database.metadata, async () => {
    if (remoteKeys.length) await database.scopedEntities.bulkDelete(remoteKeys);
    await database.metadata.bulkDelete([syncMetadataKey(userId, 'bootstrap-cursor'), syncMetadataKey(userId, 'pull-cursor')]);
  });
}

export function syncMetadataKeyForUser(userId: string, name: string): string {
  return syncMetadataKey(userId, name);
}
