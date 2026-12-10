import 'fake-indexeddb/auto';
import { afterAll, describe, expect, it } from 'vitest';
import { getLocalDatabase } from '../../lib/offline/database';
import { decryptPayload } from '../../lib/offline/crypto';
import { acknowledgeOperation, commitOfflineOperation, markOperationConflicted, pendingOperations } from '../../lib/offline/outbox';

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
    expect(await pendingOperations()).toHaveLength(1);
    const stored = await getLocalDatabase().entities.get(['customers', '6ded7790-803b-4b2d-81e0-470859cb54d7']);
    expect(stored).toBeDefined();
    expect(stored && 'data' in stored).toBe(false);
    expect(await decryptPayload(stored!.encryptedData)).toEqual({ id: '6ded7790-803b-4b2d-81e0-470859cb54d7', name: 'Test Customer' });
    await acknowledgeOperation(operation.operationId, { invoiceNumber: 'BW-2026-000001' });
    expect(await getLocalDatabase().outbox.get(operation.operationId)).toBeUndefined();
    const acknowledged = await decryptPayload(await getLocalDatabase().entities.get(['customers', '6ded7790-803b-4b2d-81e0-470859cb54d7']).then(row => row!.encryptedData));
    expect(acknowledged).toMatchObject({ status: 'synchronized', invoiceNumber: 'BW-2026-000001' });
  });

  it('retains conflicts in the outbox rather than dropping them', async () => {
    await commitOfflineOperation({ operation: conflictOperation });
    await markOperationConflicted(conflictOperation.operationId, 'Server stock changed');
    expect(await pendingOperations()).toHaveLength(0);
    const retained = await getLocalDatabase().outbox.get(conflictOperation.operationId);
    expect(retained?.status).toBe('conflict');
    expect(retained?.lastError).toBe('Server stock changed');
  });
});
