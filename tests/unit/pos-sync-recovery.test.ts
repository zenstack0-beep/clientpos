import 'fake-indexeddb/auto';
import { afterAll, expect, it, vi } from 'vitest';
import { getLocalDatabase } from '@/lib/offline/database';
import { commitOfflineOperation, retryPendingOperationsNow } from '@/lib/offline/outbox';
import { ensureSyncDeviceRegistered, syncPendingOperations } from '@/lib/offline/sync-client';
import { pushOperations } from '@/modules/synchronization/push';
import { MongoNetworkError, type Db } from 'mongodb';

afterAll(async () => { await getLocalDatabase().delete(); vi.unstubAllGlobals(); });

it('waits for a single registration and keeps the same sale queued until confirmed', async () => {
  const userId = crypto.randomUUID(), saleId = crypto.randomUUID();
  const target = new EventTarget(), posted = vi.fn();
  target.addEventListener('bw-shop-sale-posted', posted);
  vi.stubGlobal('window', target);
  vi.stubGlobal('navigator', { onLine: true });
  let attempt = 0;
  let finishRegistration!: (response: Response) => void;
  const registrationResponse = new Promise<Response>(resolve => { finishRegistration = resolve; });
  const fetcher = vi.fn(async (url: string) => {
    if (url.endsWith('/register')) return registrationResponse;
    if (url.endsWith('/push')) {
      attempt++;
      return Response.json({ results: attempt === 1 ? [] : [{
        operationId: saleId, status: 'acked',
        ...(attempt === 3 ? { sale: { invoiceNumber: 'TEST-001' } } : {})
      }] });
    }
    throw new Error('Unexpected network request');
  });
  vi.stubGlobal('fetch', fetcher);
  await commitOfflineOperation({ operation: { operationId: saleId, createdByUserId: userId, schemaVersion: 1, kind: 'sale.create', divisionId: 'aquarium-shop', payload: { recordId: saleId } } });
  const checkoutRegistration = ensureSyncDeviceRegistered(userId);
  const background = syncPendingOperations(userId);
  expect(fetcher).toHaveBeenCalledTimes(1);
  finishRegistration(Response.json({}));
  expect((await checkoutRegistration).registered).toBe(true);
  await background;
  expect((await getLocalDatabase().outbox.get(saleId))?.status).toBe('pending');
  expect(posted).not.toHaveBeenCalled();
  await retryPendingOperationsNow(userId);
  await syncPendingOperations(userId);
  expect((await getLocalDatabase().outbox.get(saleId))?.status).toBe('pending');
  expect(posted).not.toHaveBeenCalled();
  await retryPendingOperationsNow(userId);
  await syncPendingOperations(userId);
  expect(await getLocalDatabase().outbox.get(saleId)).toBeUndefined();
  expect(posted).toHaveBeenCalledTimes(1);
  expect(posted.mock.calls[0][0].detail).toEqual({ userId, saleId, invoiceNumber: 'TEST-001' });
});

it('returns a retry rather than permanently rejecting a sale after a transient database error', async () => {
  const conflictWrite = vi.fn();
  const database = { client: { startSession: () => ({ withTransaction: async () => { throw new MongoNetworkError('temporary disconnect'); }, endSession: async () => {} }) }, collection: () => ({ updateOne: conflictWrite }) } as unknown as Db;
  const userId = crypto.randomUUID(), saleId = crypto.randomUUID();
  const result = await pushOperations(database, { id: userId, role: 'owner' }, [{ operationId: saleId, kind: 'sale.create', divisionId: 'aquarium-shop', createdByUserId: userId, schemaVersion: 1, payload: { recordId: saleId, record: {} } }], crypto.randomUUID());
  expect(result).toEqual([]);
  expect(conflictWrite).not.toHaveBeenCalled();
});
