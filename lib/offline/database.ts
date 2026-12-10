'use client';

import Dexie, { type Table } from 'dexie';

export type OperationKind =
  | 'sale.create' | 'sale.return' | 'purchase.create' | 'purchase.return'
  | 'customer.payment' | 'supplier.payment' | 'expense.create'
  | 'inventory.adjust' | 'inventory.transfer' | 'inventory.consume'
  | 'farm.production' | 'farm.mortality' | 'farm.sale'
  | 'service.job' | 'service.invoice' | 'customer.create' | 'product.upsert';

export type CachedEntity = {
  collection: string;
  id: string;
  divisionId: string;
  encryptedData: EncryptedPayload;
  serverRevision: number;
  updatedAt: number;
};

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
  syncStartedAt?: number;
  lastError?: string;
};

export type EncryptedPayload = { iv: string; ciphertext: string };
export type DeviceKey = { id: 'offline-data-key'; key: CryptoKey; createdAt: number };

export type SyncMetadata = { key: string; value: string | number | boolean | object; updatedAt: number };

class BlueWaterLocalDatabase extends Dexie {
  entities!: Table<CachedEntity, [string, string]>;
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
  }
}

let localDatabase: BlueWaterLocalDatabase | undefined;
export function getLocalDatabase(): BlueWaterLocalDatabase {
  if (typeof window === 'undefined') throw new Error('Local business storage is only available in the browser.');
  return localDatabase ??= new BlueWaterLocalDatabase();
}
