import 'fake-indexeddb/auto';
import { afterAll, describe, expect, it } from 'vitest';
import { getLocalDatabase, prepareUserSync, projectionTargets } from '../../lib/offline/database';
import { decryptPayload } from '../../lib/offline/crypto';
import { acknowledgeOperation, applyRemoteSyncPage, commitOfflineOperation, markOperationConflicted, pendingOperations, unresolvedCashSessionOperations } from '../../lib/offline/outbox';

Object.defineProperty(globalThis, 'window', { value: globalThis, configurable: true });

const operation = {
  operationId: 'b9afdd3e-8057-4b91-a861-33f83b4d70e1', createdByUserId: '8d5d812c-e4a3-4329-bd00-26af49edc87f', schemaVersion: 1 as const, kind: 'customer.create' as const,
  divisionId: 'aquarium-shop', payload: { recordId: '6ded7790-803b-4b2d-81e0-470859cb54d7', record: { name: 'Test Customer' } }
};
const conflictOperation = {
  ...operation,
  operationId: 'bbde25ed-5a83-4d9e-b810-0f1f3c9bb2ad',
  payload: { recordId: 'ab151831-522a-4d46-9ac8-123473c4b123', record: { name: 'Conflict Customer' } }
};

describe('IndexedDB outbox', () => {
  afterAll(async () => { await getLocalDatabase().delete(); });

  it('commits an operation and local projection together and keeps retries idempotent', async () => {
    await commitOfflineOperation({ operation, projections: [{ collection: 'customers', id: '6ded7790-803b-4b2d-81e0-470859cb54d7', divisionId: 'aquarium-shop', data: { id: '6ded7790-803b-4b2d-81e0-470859cb54d7', name: 'Test Customer' }, serverRevision: 0, updatedAt: 0 }] });
    await commitOfflineOperation({ operation, projections: [{ collection: 'customers', id: '6ded7790-803b-4b2d-81e0-470859cb54d7', divisionId: 'aquarium-shop', data: { id: '6ded7790-803b-4b2d-81e0-470859cb54d7', name: 'Changed on retry' }, serverRevision: 0, updatedAt: 0 }] });
    expect(await pendingOperations(operation.createdByUserId)).toHaveLength(1);
    expect(await pendingOperations('68aafdda-10d7-4f13-a312-67098d631d68')).toHaveLength(0);
    const stored = await getLocalDatabase().scopedEntities.get([operation.createdByUserId, 'customers', '6ded7790-803b-4b2d-81e0-470859cb54d7']);
    expect(stored).toBeDefined();
    expect(stored && 'data' in stored).toBe(false);
    expect(await decryptPayload(stored!.encryptedData)).toEqual({ id: '6ded7790-803b-4b2d-81e0-470859cb54d7', name: 'Test Customer' });
    await applyRemoteSyncPage(operation.createdByUserId, [{ collection: 'customers', id: '6ded7790-803b-4b2d-81e0-470859cb54d7', divisionId: 'aquarium-shop', revision: 1, updatedAt: Date.now() + 10_000, data: { id: '6ded7790-803b-4b2d-81e0-470859cb54d7', name: 'Cloud overwrite' } }], {});
    const pendingProjection = await getLocalDatabase().scopedEntities.get([operation.createdByUserId, 'customers', '6ded7790-803b-4b2d-81e0-470859cb54d7']);
    expect(await decryptPayload(pendingProjection!.encryptedData)).toEqual({ id: '6ded7790-803b-4b2d-81e0-470859cb54d7', name: 'Test Customer' });
    await acknowledgeOperation(operation.createdByUserId, operation.operationId, { invoiceNumber: 'BW-2026-000001' });
    expect(await getLocalDatabase().outbox.get(operation.operationId)).toBeUndefined();
    const acknowledged = await decryptPayload(await getLocalDatabase().scopedEntities.get([operation.createdByUserId, 'customers', '6ded7790-803b-4b2d-81e0-470859cb54d7']).then(row => row!.encryptedData));
    expect(acknowledged).toMatchObject({ syncState: 'synchronized', invoiceNumber: 'BW-2026-000001' });
  });

  it('stores a CSV import batch and its product projections atomically, then acknowledges every imported row', async () => {
    const userId = '4c86f803-56c3-4eab-9a5c-7beddb159692';
    const operationId = '1122ca17-0357-435e-87e1-6c76e01236ec';
    const productIds = ['fd88a555-02a4-497e-9eb3-18f8e1db0476', 'e495c9ef-2938-42a0-804d-006e73178a5d'];
    const payload = { recordId: operationId, record: { importId: operationId, rows: productIds.map(recordId => ({ recordId })) } };
    await commitOfflineOperation({
      operation: { ...operation, operationId, createdByUserId: userId, kind: 'product.import', divisionId: 'aquarium-shop', payload },
      projections: productIds.map((id, index) => ({ collection: 'products', id, divisionId: 'aquarium-shop', data: { id, name: `Fish ${index}`, syncState: 'pending' }, serverRevision: 0, updatedAt: 0 }))
    });
    expect(projectionTargets('product.import', payload)).toEqual(productIds.map(id => ({ collection: 'products', id })));
    await applyRemoteSyncPage(userId, [{ collection: 'products', id: productIds[0], divisionId: 'aquarium-shop', revision: 2, updatedAt: Date.now() + 10_000, data: { id: productIds[0], name: 'Cloud copy' } }], {});
    expect(await decryptPayload((await getLocalDatabase().scopedEntities.get([userId, 'products', productIds[0]]))!.encryptedData)).toMatchObject({ name: 'Fish 0', syncState: 'pending' });
    await acknowledgeOperation(userId, operationId, { importId: operationId, importedCount: 2 });
    expect(await getLocalDatabase().outbox.get(operationId)).toBeUndefined();
    for (const [index, id] of productIds.entries()) {
      const projection = await getLocalDatabase().scopedEntities.get([userId, 'products', id]);
      expect(projection?.serverRevision).toBe(1);
      expect(await decryptPayload(projection!.encryptedData)).toMatchObject({ name: `Fish ${index}`, syncState: 'synchronized' });
    }
  });

  it('retains conflicts in the outbox rather than dropping them', async () => {
    await commitOfflineOperation({ operation: conflictOperation });
    await markOperationConflicted(conflictOperation.createdByUserId, conflictOperation.operationId, 'Server stock changed');
    expect(await pendingOperations(conflictOperation.createdByUserId)).toHaveLength(0);
    const retained = await getLocalDatabase().outbox.get(conflictOperation.operationId);
    expect(retained?.status).toBe('conflict');
    expect(retained?.lastError).toBe('Server stock changed');
  });

  it('protects the tank projection while offline production or mortality is pending', async () => {
    const userId = '4c86f803-56c3-4eab-9a5c-7beddb159693';
    const tankId = 'fd88a555-02a4-497e-9eb3-18f8e1db0477';
    const batchId = 'e495c9ef-2938-42a0-804d-006e73178a5e';
    const eventId = '31439dd5-eac6-44fe-9eaa-b9ef8886d1fd';
    const operationId = '1122ca17-0357-435e-87e1-6c76e01236ed';
    const record = { batchId, tankId, quantity: '3' };
    await commitOfflineOperation({
      operation: { ...operation, operationId, createdByUserId: userId, kind: 'farm.mortality', divisionId: 'fish-farm', payload: { recordId: eventId, record } },
      projections: [{ collection: 'farm_tanks', id: tankId, divisionId: 'fish-farm', data: { id: tankId, currentFishCount: 7 }, serverRevision: 0, updatedAt: Date.now() }]
    });
    expect(projectionTargets('farm.mortality', { recordId: eventId, record })).toEqual([
      { collection: 'farm_events', id: eventId },
      { collection: 'fish_batches', id: batchId },
      { collection: 'farm_tanks', id: tankId }
    ]);
    expect(projectionTargets('farm.production', { recordId: batchId, record: { tankId } })).toEqual([
      { collection: 'fish_batches', id: batchId },
      { collection: 'farm_tanks', id: tankId }
    ]);
    await applyRemoteSyncPage(userId, [{ collection: 'farm_tanks', id: tankId, divisionId: 'fish-farm', revision: 9, updatedAt: Date.now() + 10_000, data: { id: tankId, currentFishCount: 10 } }], {});
    const localTank = await getLocalDatabase().scopedEntities.get([userId, 'farm_tanks', tankId]);
    expect(await decryptPayload(localTank!.encryptedData)).toEqual({ id: tankId, currentFishCount: 7 });
  });

  it('removes a revoked technician job projection and preserves one with pending local work', async () => {
    const userId = '4c86f803-56c3-4eab-9a5c-7beddb159694';
    const jobId = 'fd88a555-02a4-497e-9eb3-18f8e1db0478';
    const eventId = 'e495c9ef-2938-42a0-804d-006e73178a5f';
    const operationId = '31439dd5-eac6-44fe-9eaa-b9ef8886d1fe';
    await applyRemoteSyncPage(userId, [{ collection: 'service_jobs', id: jobId, divisionId: 'aquarium-service', revision: 1, updatedAt: Date.now(), data: { id: jobId, customerName: 'Harbour Hotel', status: 'assigned' } }], {});
    await applyRemoteSyncPage(userId, [{ collection: 'service_jobs', id: jobId, divisionId: 'aquarium-service', revision: 5, updatedAt: Date.now() + 10_000, data: { id: jobId, deleted: true } }], {});
    expect(await getLocalDatabase().scopedEntities.get([userId, 'service_jobs', jobId])).toBeUndefined();

    await commitOfflineOperation({
      operation: { ...operation, operationId, createdByUserId: userId, kind: 'service.job', divisionId: 'aquarium-service', payload: { recordId: jobId, record: { eventId, jobId, action: 'update' } } },
      projections: [{ collection: 'service_jobs', id: jobId, divisionId: 'aquarium-service', data: { id: jobId, status: 'in_progress' }, serverRevision: 1, updatedAt: Date.now() + 20_000 }]
    });
    await applyRemoteSyncPage(userId, [{ collection: 'service_jobs', id: jobId, divisionId: 'aquarium-service', revision: 6, updatedAt: Date.now() + 30_000, data: { id: jobId, deleted: true } }], {});
    const pending = await getLocalDatabase().scopedEntities.get([userId, 'service_jobs', jobId]);
    expect(pending).toBeDefined();
    expect(await decryptPayload(pending!.encryptedData)).toEqual({ id: jobId, status: 'in_progress' });
  });

  it('finds unresolved cash operations for a drawer and retains conflict status', async () => {
    const userId = 'c42ae965-39e7-442f-a947-4d0ed845d2f1';
    const sessionId = 'f3820f95-0c7b-4c1b-9247-b5dd11bd6e98';
    const saleOperationId = '5c1847f5-e670-4c75-aef2-06a6b80e6b56';
    const paymentOperationId = '65be1d30-1d1b-4512-89ac-8cb6c914e8dd';
    const purchaseOperationId = 'd4d9b5bf-1333-4cc6-94b9-a7324767095c';
    const purchaseReturnOperationId = '19d6a23d-3ce7-42cb-bd3e-36a50fde5972';
    await commitOfflineOperation({ operation: {
      ...operation, operationId: saleOperationId, createdByUserId: userId, kind: 'sale.create',
      payload: { recordId: '82169023-cc27-4539-af69-e5997aeff278', record: { cashSessionId: sessionId, payments: [{ method: 'cash', amount: '10.00' }] } }
    } });
    await commitOfflineOperation({ operation: {
      ...operation, operationId: paymentOperationId, createdByUserId: userId, kind: 'customer.payment',
      payload: { recordId: 'b4475714-70e4-4de7-8c24-6f0822b88cda', record: { cashSessionId: sessionId, method: 'cash' } }
    } });
    await commitOfflineOperation({ operation: {
      ...operation, operationId: purchaseOperationId, createdByUserId: userId, kind: 'purchase.create',
      payload: { recordId: '43e29d8f-0ed4-43f6-9c98-5ce7f5250b63', record: { cashSessionId: sessionId, payments: [{ method: 'cash', amount: '15.00' }] } }
    } });
    await commitOfflineOperation({ operation: {
      ...operation, operationId: purchaseReturnOperationId, createdByUserId: userId, kind: 'purchase.return',
      payload: { recordId: '91d76c46-5c10-4c90-8302-d8f2ac5e35c7', record: { cashSessionId: sessionId, refundMethod: 'cash' } }
    } });
    await commitOfflineOperation({ operation: {
      ...operation, operationId: 'dc067d70-6eef-42dc-bc4e-b4d461fbd6b1', createdByUserId: userId, kind: 'supplier.payment',
      payload: { recordId: '0ae4e0e5-77c6-49a8-9267-bc9237862bcf', record: { cashSessionId: '07b5ab70-97a4-4727-af19-e837ab107786', method: 'cash' } }
    } });
    expect(await unresolvedCashSessionOperations(userId, sessionId)).toHaveLength(4);
    expect(await unresolvedCashSessionOperations(userId, sessionId)).toContainEqual({ operationId: purchaseOperationId, kind: 'purchase.create', status: 'pending' });
    expect(await unresolvedCashSessionOperations(userId, sessionId)).toContainEqual({ operationId: purchaseReturnOperationId, kind: 'purchase.return', status: 'pending' });
    await markOperationConflicted(userId, saleOperationId, 'Session closed');
    expect(await unresolvedCashSessionOperations(userId, sessionId)).toContainEqual({ operationId: saleOperationId, kind: 'sale.create', status: 'conflict' });
    expect((await unresolvedCashSessionOperations(userId, sessionId)).map(row => row.operationId)).not.toContain('dc067d70-6eef-42dc-bc4e-b4d461fbd6b1');
  });

  it('clears a previous-role cache but retains encrypted pending operations', async () => {
    const userId = 'f741d772-b663-4732-9036-85fce12626ac';
    const operationId = 'e7436720-3ae2-4e80-9750-7360fd1a3c88';
    const recordId = 'afefc8b2-5f39-4ed4-9aa0-06529ff25f03';
    await commitOfflineOperation({
      operation: { ...operation, operationId, createdByUserId: userId, payload: { recordId, record: { name: 'Role scoped customer' } } },
      projections: [{ collection: 'customers', id: recordId, divisionId: 'aquarium-shop', data: { id: recordId, name: 'Role scoped customer' }, serverRevision: 0, updatedAt: 0 }]
    });
    await prepareUserSync(userId, 'manager');
    await prepareUserSync(userId, 'cashier');
    expect(await getLocalDatabase().scopedEntities.get([userId, 'customers', recordId])).toBeUndefined();
    expect(await getLocalDatabase().outbox.get(operationId)).toBeDefined();
    expect(await pendingOperations(userId)).toHaveLength(1);
  });
});
