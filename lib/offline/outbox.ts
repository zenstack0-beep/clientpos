'use client';

import { getLocalDatabase, type CachedEntity, type EncryptedPayload, type PendingOperation } from './database';
import { decryptPayload, encryptPayload } from './crypto';

type LocalEntityProjection = Omit<CachedEntity, 'encryptedData'> & { data: Record<string, unknown> };
type LocalOperation = Omit<PendingOperation, 'createdAt' | 'status' | 'attempts' | 'encryptedPayload'> & { payload: Record<string, unknown> };
export type HydratedOperation = Omit<PendingOperation, 'encryptedPayload'> & { payload: Record<string, unknown> };
type LocalCommit = {
  operation: LocalOperation;
  projections?: LocalEntityProjection[];
};

export async function commitOfflineOperation({ operation, projections = [] }: LocalCommit): Promise<void> {
  const database = getLocalDatabase();
  const now = Date.now();
  const [encryptedPayload, encryptedProjections] = await Promise.all([
    encryptPayload(operation.payload),
    Promise.all(projections.map(async entity => ({ ...entity, encryptedData: await encryptPayload(entity.data) })))
  ]);
  await database.transaction('rw', database.outbox, database.entities, async () => {
    const existing = await database.outbox.get(operation.operationId);
    if (existing) return;
    const { payload: _payload, ...metadata } = operation;
    await database.outbox.add({ ...metadata, encryptedPayload, createdAt: now, status: 'pending', attempts: 0 });
    if (encryptedProjections.length) await database.entities.bulkPut(encryptedProjections.map(({ data: _data, ...entity }) => ({ ...entity, updatedAt: now })));
  });
}

export async function pendingOperations(limit = 100): Promise<HydratedOperation[]> {
  const database = getLocalDatabase();
  const stale = await database.outbox.where('status').equals('syncing').toArray();
  const now = Date.now();
  for (const operation of stale) if (!operation.syncStartedAt || now - operation.syncStartedAt > 120_000) await database.outbox.update(operation.operationId, { status: 'pending', syncStartedAt: undefined });
  const rows = await database.outbox.where('status').equals('pending').sortBy('createdAt').then(items => items.slice(0, Math.min(Math.max(limit, 1), 500)));
  return Promise.all(rows.map(async ({ encryptedPayload, ...operation }) => ({ ...operation, payload: await decryptPayload(encryptedPayload) })));
}

export async function acknowledgeOperation(operationId: string, result?: { invoiceNumber?: string; purchaseNumber?: string; receiptNumber?: string; transferNumber?: string; adjustmentNumber?: string; returnNumber?: string; recordId?: string; totalAmount?: string; dueAmount?: string; appliedAmount?: string; advanceAmount?: string; quantity?: string; quantityDelta?: string; totalCost?: string; refundAmount?: string }): Promise<void> {
  const database = getLocalDatabase();
  const queuedOperation = await database.outbox.get(operationId);
  if (!queuedOperation) return;
  // WebCrypto must finish before opening the IndexedDB write transaction. Awaiting
  // crypto work inside an IndexedDB transaction can let browsers auto-close it.
  const payload = await decryptPayload<Record<string, unknown>>(queuedOperation.encryptedPayload);
  const collection = queuedOperation.kind === 'customer.create' ? 'customers' : queuedOperation.kind.startsWith('product.') ? 'products' : queuedOperation.kind === 'sale.create' ? 'sales' : queuedOperation.kind === 'sale.return' ? 'sale_returns' : queuedOperation.kind === 'purchase.create' ? 'purchases' : queuedOperation.kind === 'purchase.return' ? 'purchase_returns' : queuedOperation.kind === 'customer.payment' ? 'customer_payments' : queuedOperation.kind === 'supplier.payment' ? 'supplier_payments' : queuedOperation.kind === 'inventory.transfer' ? 'inventory_transfers' : queuedOperation.kind === 'inventory.adjust' ? 'inventory_adjustments' : queuedOperation.kind === 'farm.production' ? 'fish_batches' : queuedOperation.kind === 'farm.mortality' ? 'farm_events' : '';
  const entityKey: [string, string] | undefined = collection && typeof payload.recordId === 'string' ? [collection, payload.recordId] : undefined;
  const entitySnapshot = entityKey ? await database.entities.get(entityKey) : undefined;
  let nextEncryptedData: EncryptedPayload | undefined;
  if (entitySnapshot) {
    const currentData = await decryptPayload<Record<string, unknown>>(entitySnapshot.encryptedData);
    nextEncryptedData = await encryptPayload({ ...currentData, ...result, status: 'synchronized' });
  }
  await database.transaction('rw', database.outbox, database.entities, async () => {
    const operation = await database.outbox.get(operationId);
    if (!operation) return;
    if (entityKey && nextEncryptedData) {
      const current = await database.entities.get(entityKey);
      if (current) await database.entities.update(entityKey, {
        serverRevision: Math.max(current.serverRevision, 1),
        ...(current.updatedAt === entitySnapshot?.updatedAt ? { encryptedData: nextEncryptedData } : {})
      });
    }
    await database.outbox.delete(operationId);
  });
}

export async function markOperationRejected(operationId: string, reason: string): Promise<void> {
  const database = getLocalDatabase();
  await database.outbox.update(operationId, { status: 'rejected', syncStartedAt: undefined, lastError: reason.slice(0, 240) });
}

export async function markOperationConflicted(operationId: string, reason: string): Promise<void> {
  const database = getLocalDatabase();
  await database.transaction('rw', database.outbox, async () => {
    const operation = await database.outbox.get(operationId);
    if (!operation) return;
    await database.outbox.update(operationId, { status: 'conflict', lastError: reason.slice(0, 240) });
  });
}

export async function retryOperation(operationId: string): Promise<void> {
  const database = getLocalDatabase();
  await database.outbox.update(operationId, { status: 'pending', lastError: undefined });
}
