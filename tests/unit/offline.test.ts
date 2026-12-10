import 'fake-indexeddb/auto';
import { afterAll, describe, expect, it } from 'vitest';
import { getLocalDatabase, prepareUserSync } from '../../lib/offline/database';
import { decryptPayload } from '../../lib/offline/crypto';
import { acknowledgeOperation, applyRemoteSyncPage, commitOfflineOperation, markOperationConflicted, pendingOperations } from '../../lib/offline/outbox';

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
    expect(acknowledged).toMatchObject({ status: 'synchronized', invoiceNumber: 'BW-2026-000001' });
  });

  it('retains conflicts in the outbox rather than dropping them', async () => {
    await commitOfflineOperation({ operation: conflictOperation });
    await markOperationConflicted(conflictOperation.createdByUserId, conflictOperation.operationId, 'Server stock changed');
    expect(await pendingOperations(conflictOperation.createdByUserId)).toHaveLength(0);
    const retained = await getLocalDatabase().outbox.get(conflictOperation.operationId);
    expect(retained?.status).toBe('conflict');
    expect(retained?.lastError).toBe('Server stock changed');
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
