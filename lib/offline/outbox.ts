'use client';

import { getLocalDatabase, prepareLocalData, projectionTargets, syncMetadataKeyForUser, type CachedEntity, type EncryptedPayload, type PendingOperation, type RemoteSyncEntity } from './database';
import { decryptPayload, encryptPayload } from './crypto';
import { settingsAcknowledgementKey } from './settings-synchronization';

type LocalEntityProjection = Omit<CachedEntity, 'userId' | 'encryptedData'> & { data: Record<string, unknown> };
type LocalOperation = Omit<PendingOperation, 'createdAt' | 'status' | 'attempts' | 'encryptedPayload'> & { payload: Record<string, unknown> };
export type HydratedOperation = Omit<PendingOperation, 'encryptedPayload'> & { payload: Record<string, unknown> };
type LocalCommit = {
  operation: LocalOperation;
  projections?: LocalEntityProjection[];
};

export async function commitOfflineOperation({ operation, projections = [] }: LocalCommit): Promise<void> {
  await prepareLocalData(operation.createdByUserId);
  const database = getLocalDatabase();
  const now = Date.now();
  const [encryptedPayload, encryptedProjections] = await Promise.all([
    encryptPayload(operation.payload),
    Promise.all(projections.map(async entity => ({ ...entity, encryptedData: await encryptPayload(entity.data) })))
  ]);
  await database.transaction('rw', database.outbox, database.scopedEntities, async () => {
    const existing = await database.outbox.get(operation.operationId);
    if (existing) return;
    const { payload: _payload, ...metadata } = operation;
    await database.outbox.add({ ...metadata, encryptedPayload, createdAt: now, status: 'pending', attempts: 0 });
    if (encryptedProjections.length) await database.scopedEntities.bulkPut(encryptedProjections.map(({ data: _data, ...entity }) => ({ ...entity, userId: operation.createdByUserId, updatedAt: now })));
  });
}

export async function pendingOperations(userId: string, limit = 100): Promise<HydratedOperation[]> {
  await prepareLocalData(userId);
  const database = getLocalDatabase();
  const stale = await database.outbox.where('[createdByUserId+status]').equals([userId, 'syncing']).toArray();
  const now = Date.now();
  for (const operation of stale) if (!operation.syncStartedAt || now - operation.syncStartedAt > 120_000) await database.outbox.update(operation.operationId, { status: 'pending', syncStartedAt: undefined });
  const rows = await database.outbox.where('[createdByUserId+status]').equals([userId, 'pending']).sortBy('createdAt').then(items => items.filter(item => !item.nextAttemptAt || item.nextAttemptAt <= now).slice(0, Math.min(Math.max(limit, 1), 500)));
  return Promise.all(rows.map(async ({ encryptedPayload, ...operation }) => ({ ...operation, payload: await decryptPayload(encryptedPayload) })));
}

export async function retryPendingOperationsNow(userId: string): Promise<number> {
  if (!userId) return 0;
  await prepareLocalData(userId);
  const database = getLocalDatabase();
  const [pending, syncing] = await Promise.all([
    database.outbox.where('[createdByUserId+status]').equals([userId, 'pending']).toArray(),
    database.outbox.where('[createdByUserId+status]').equals([userId, 'syncing']).toArray()
  ]);
  const now = Date.now();
  const staleSyncing = syncing.filter(operation => !operation.syncStartedAt || now - operation.syncStartedAt > 120_000);
  const staleIds = new Set(staleSyncing.map(operation => operation.operationId));
  await database.transaction('rw', database.outbox, async () => {
    for (const operation of [...pending, ...staleSyncing]) {
      const current = await database.outbox.get(operation.operationId);
      if (!current || current.createdByUserId !== userId) continue;
      if (current.status === 'pending') {
        await database.outbox.update(operation.operationId, { nextAttemptAt: undefined, lastError: undefined });
      } else if (current.status === 'syncing' && staleIds.has(current.operationId)) {
        await database.outbox.update(operation.operationId, { status: 'pending', syncStartedAt: undefined, nextAttemptAt: undefined, lastError: undefined });
      }
    }
  });
  return pending.length + staleSyncing.length;
}

export async function unresolvedCashSessionOperations(userId: string, sessionId: string): Promise<Array<{ operationId: string; kind: PendingOperation['kind']; status: PendingOperation['status'] }>> {
  await prepareLocalData(userId);
  const database = getLocalDatabase();
  const candidates = await database.outbox.where('createdByUserId').equals(userId).toArray();
  const relevant = candidates.filter(operation => ['sale.create', 'sale.return', 'purchase.create', 'purchase.return', 'customer.payment', 'supplier.payment'].includes(operation.kind));
  const matches: Array<{ operationId: string; kind: PendingOperation['kind']; status: PendingOperation['status'] }> = [];
  for (const operation of relevant) {
    const payload = await decryptPayload<Record<string, unknown>>(operation.encryptedPayload);
    const record = payload.record && typeof payload.record === 'object' ? payload.record as Record<string, unknown> : {};
    let belongsToSession = false;
    if (operation.kind === 'sale.create') {
      const payments = Array.isArray(record.payments) ? record.payments as Array<Record<string, unknown>> : [];
      belongsToSession = record.cashSessionId === sessionId && payments.some(payment => payment.method === 'cash');
    } else if (operation.kind === 'customer.payment' || operation.kind === 'supplier.payment') {
      belongsToSession = record.cashSessionId === sessionId && record.method === 'cash';
    } else if (operation.kind === 'purchase.create') {
      const payments = Array.isArray(record.payments) ? record.payments as Array<Record<string, unknown>> : [];
      belongsToSession = record.cashSessionId === sessionId && payments.some(payment => payment.method === 'cash' && Number(payment.amount) > 0);
    } else if (operation.kind === 'purchase.return') {
      belongsToSession = record.refundMethod === 'cash' && record.cashSessionId === sessionId;
    } else if (operation.kind === 'sale.return') {
      belongsToSession = record.refundMethod === 'cash' && (!record.cashSessionId || record.cashSessionId === sessionId);
    }
    if (belongsToSession) matches.push({ operationId: operation.operationId, kind: operation.kind, status: operation.status });
  }
  return matches;
}

export async function acknowledgeOperation(userId: string, operationId: string, result?: { invoiceNumber?: string; purchaseNumber?: string; receiptNumber?: string; transferNumber?: string; adjustmentNumber?: string; returnNumber?: string; jobNumber?: string; recordId?: string; revision?: number; importId?: string; importedCount?: number; totalAmount?: string; dueAmount?: string; appliedAmount?: string; advanceAmount?: string; quantity?: string; quantityDelta?: string; totalCost?: string; refundAmount?: string }): Promise<void> {
  await prepareLocalData(userId);
  const database = getLocalDatabase();
  const queuedOperation = await database.outbox.get(operationId);
  if (!queuedOperation || queuedOperation.createdByUserId !== userId) return;
  // WebCrypto must finish before opening the IndexedDB write transaction. Awaiting
  // crypto work inside an IndexedDB transaction can let browsers auto-close it.
  const payload = await decryptPayload<Record<string, unknown>>(queuedOperation.encryptedPayload);
  if (queuedOperation.kind === 'product.import') {
    const record = payload.record && typeof payload.record === 'object' ? payload.record as Record<string, unknown> : {};
    const importedRows = Array.isArray(record.rows) ? record.rows as Array<Record<string, unknown>> : [];
    const prepared = await Promise.all(importedRows.filter(row => typeof row.recordId === 'string').map(async row => {
      const key: [string, string, string] = [userId, 'products', row.recordId as string];
      const snapshot = await database.scopedEntities.get(key);
      if (!snapshot) return { key, snapshot: undefined, encryptedData: undefined };
      const data = await decryptPayload<Record<string, unknown>>(snapshot.encryptedData);
      return { key, snapshot, encryptedData: await encryptPayload({ ...data, syncState: 'synchronized' }) };
    }));
    await database.transaction('rw', database.outbox, database.scopedEntities, async () => {
      const operation = await database.outbox.get(operationId);
      if (!operation || operation.createdByUserId !== userId) return;
      for (const item of prepared) {
        if (!item.snapshot || !item.encryptedData) continue;
        const current = await database.scopedEntities.get(item.key);
        if (current) await database.scopedEntities.update(item.key, {
          serverRevision: Math.max(current.serverRevision, 1), updatedAt: 0,
          ...(current.updatedAt === item.snapshot.updatedAt ? { encryptedData: item.encryptedData } : {})
        });
      }
      await database.outbox.delete(operationId);
    });
    return;
  }
  const collection = queuedOperation.kind === 'business.settings' ? 'business_config' : queuedOperation.kind === 'customer.create' ? 'customers' : queuedOperation.kind.startsWith('product.') ? 'products' : queuedOperation.kind === 'sale.create' ? 'sales' : queuedOperation.kind === 'sale.return' ? 'sale_returns' : queuedOperation.kind === 'purchase.create' ? 'purchases' : queuedOperation.kind === 'purchase.return' ? 'purchase_returns' : queuedOperation.kind === 'customer.payment' ? 'customer_payments' : queuedOperation.kind === 'supplier.payment' ? 'supplier_payments' : queuedOperation.kind === 'inventory.transfer' ? 'inventory_transfers' : queuedOperation.kind === 'inventory.adjust' ? 'inventory_adjustments' : queuedOperation.kind === 'inventory.consume' ? 'service_material_issues' : queuedOperation.kind === 'farm.production' ? 'fish_batches' : queuedOperation.kind === 'farm.mortality' ? 'farm_events' : queuedOperation.kind === 'farm.tank.create' ? 'farm_tanks' : queuedOperation.kind === 'service.job' ? 'service_jobs' : '';
  const entityKey: [string, string, string] | undefined = collection && typeof payload.recordId === 'string' ? [userId, collection, payload.recordId] : undefined;
  const entitySnapshot = entityKey ? await database.scopedEntities.get(entityKey) : undefined;
  let nextEncryptedData: EncryptedPayload | undefined;
  if (entitySnapshot) {
    const currentData = await decryptPayload<Record<string, unknown>>(entitySnapshot.encryptedData);
    nextEncryptedData = await encryptPayload({ ...currentData, ...result, syncState: 'synchronized' });
  }
  await database.transaction('rw', database.outbox, database.scopedEntities, database.metadata, async () => {
    const operation = await database.outbox.get(operationId);
    if (!operation || operation.createdByUserId !== userId) return;
    if (entityKey && nextEncryptedData) {
      const current = await database.scopedEntities.get(entityKey);
      if (current) await database.scopedEntities.update(entityKey, {
        serverRevision: Math.max(current.serverRevision, typeof result?.revision === 'number' ? result.revision : 1),
        updatedAt: 0,
        ...(current.updatedAt === entitySnapshot?.updatedAt ? { encryptedData: nextEncryptedData } : {})
      });
    }
    if (operation.kind === 'business.settings' && typeof result?.revision === 'number' && Number.isSafeInteger(result.revision) && result.revision > 0) {
      await database.metadata.put({ key: settingsAcknowledgementKey(userId), value: { operationId, revision: result.revision }, updatedAt: Date.now() });
    }
    await database.outbox.delete(operationId);
  });
}

export async function markOperationRejected(userId: string, operationId: string, reason: string): Promise<void> {
  const database = getLocalDatabase();
  const operation = await database.outbox.get(operationId);
  if (!operation || operation.createdByUserId !== userId) return;
  await database.outbox.update(operationId, { status: 'rejected', syncStartedAt: undefined, lastError: reason.slice(0, 240) });
}

export async function markOperationConflicted(userId: string, operationId: string, reason: string): Promise<void> {
  const database = getLocalDatabase();
  const operation = await database.outbox.get(operationId);
  if (!operation || operation.createdByUserId !== userId) return;
  await database.transaction('rw', database.outbox, async () => {
    const operation = await database.outbox.get(operationId);
    if (!operation) return;
    await database.outbox.update(operationId, { status: 'conflict', lastError: reason.slice(0, 240) });
  });
}

export async function retryOperation(userId: string, operationId: string): Promise<void> {
  const database = getLocalDatabase();
  const operation = await database.outbox.get(operationId);
  if (operation?.createdByUserId === userId) await database.outbox.update(operationId, { status: 'pending', nextAttemptAt: undefined, lastError: undefined });
}

export async function applyRemoteSyncPage(userId: string, entities: RemoteSyncEntity[], metadata: { bootstrapCursor?: string | null; pullCursor?: string | null }): Promise<number> {
  await prepareLocalData(userId);
  const database = getLocalDatabase();
  const outbox = await database.outbox.where('createdByUserId').equals(userId).toArray();
  const pendingTargets = new Set<string>();
  for (const operation of outbox) {
    const payload = await decryptPayload<Record<string, unknown>>(operation.encryptedPayload);
    for (const target of projectionTargets(operation.kind, payload)) pendingTargets.add(`${target.collection}\u0000${target.id}`);
  }
  const prepared = await Promise.all(entities.map(async entity => ({
    entity,
    encryptedData: entity.data.deleted === true ? undefined : await encryptPayload(entity.data)
  })));
  let applied = 0;
  await database.transaction('rw', database.scopedEntities, database.metadata, async () => {
    for (const { entity, encryptedData } of prepared) {
      if (pendingTargets.has(`${entity.collection}\u0000${entity.id}`)) continue;
      const key: [string, string, string] = [userId, entity.collection, entity.id];
      const current = await database.scopedEntities.get(key);
      const updatedAt = Math.max(0, entity.updatedAt);
      if (current && current.serverRevision > 0 && current.updatedAt > updatedAt) continue;
      if (entity.data.deleted === true) {
        if (current) { await database.scopedEntities.delete(key); applied++; }
        continue;
      }
      if (!encryptedData) continue;
      await database.scopedEntities.put({ userId, collection: entity.collection, id: entity.id, divisionId: entity.divisionId, serverRevision: Math.max(0, entity.revision), updatedAt, encryptedData });
      applied++;
    }
    const now = Date.now();
    if (metadata.bootstrapCursor === null) await database.metadata.delete(syncMetadataKeyForUser(userId, 'bootstrap-cursor'));
    else if (metadata.bootstrapCursor !== undefined) await database.metadata.put({ key: syncMetadataKeyForUser(userId, 'bootstrap-cursor'), value: metadata.bootstrapCursor, updatedAt: now });
    if (metadata.pullCursor === null) await database.metadata.delete(syncMetadataKeyForUser(userId, 'pull-cursor'));
    else if (metadata.pullCursor !== undefined) await database.metadata.put({ key: syncMetadataKeyForUser(userId, 'pull-cursor'), value: metadata.pullCursor, updatedAt: now });
  });
  return applied;
}
