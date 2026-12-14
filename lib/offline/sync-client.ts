'use client';

import { clearRemoteSyncCache, getLocalDatabase, prepareUserSync, syncMetadataKeyForUser, type RemoteSyncEntity } from './database';
import { acknowledgeOperation, applyRemoteSyncPage, markOperationConflicted, markOperationRejected, pendingOperations } from './outbox';
import { CASH_SESSION_DEVICE_HEADER } from '@/lib/security/cash-session-device';
import { selectSyncBatch } from './sync-batch';

type PushResult = { operationId: string; status: 'acked' | 'conflict' | 'rejected' | 'retry'; sale?: { invoiceNumber: string; totalAmount: string; dueAmount: string }; purchase?: { purchaseNumber: string; totalAmount: string; dueAmount: string }; payment?: { receiptNumber: string; amount: string; appliedAmount: string; advanceAmount: string }; transfer?: { transferNumber: string; quantity: string; totalCost: string }; adjustment?: { adjustmentNumber: string; quantityDelta: string; totalCost: string }; farm?: { recordId: string }; product?: { revision: number }; productImport?: { importId: string; importedCount: number }; serviceJob?: { jobNumber: string }; serviceMaterial?: { totalCost?: string }; saleReturn?: { returnNumber: string; refundAmount: string }; purchaseReturn?: { returnNumber: string; refundAmount: string }; settings?: { revision: number }; error?: string };
const currentSync = new Map<string, Promise<{ sent: number; acked: number; failed: number; pulled: number }>>();
const volatileDeviceIds = new Map<string, string>();
const registeredDevices = new Map<string, string>();

export function syncDeviceStorageKey(userId: string): string {
  if (!userId) throw new Error('An authenticated user is required for a sync device ID.');
  return `bw-sync-device-id:${userId}`;
}

export function getSyncDeviceId(userId: string): string {
  if (!userId) throw new Error('An authenticated user is required for a sync device ID.');
  const volatile = volatileDeviceIds.get(userId);
  if (volatile) return volatile;
  try {
    const storageKey = syncDeviceStorageKey(userId);
    const saved = window.localStorage.getItem(storageKey);
    if (saved && /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(saved)) { volatileDeviceIds.set(userId, saved); return saved; }
    const created = crypto.randomUUID();
    window.localStorage.setItem(storageKey, created);
    window.localStorage.removeItem('bw-sync-device-id');
    volatileDeviceIds.set(userId, created);
    return created;
  } catch {
    const created = crypto.randomUUID();
    volatileDeviceIds.set(userId, created);
    return created;
  }
}

export function cashSessionDeviceHeaders(userId: string): Record<string, string> {
  return { [CASH_SESSION_DEVICE_HEADER]: getSyncDeviceId(userId) };
}

function signalDeviceAccess(message: string | null) {
  window.dispatchEvent(new CustomEvent('bw-sync-device-access', { detail: message }));
}

function getSyncDeviceLabel(): string {
  return typeof navigator !== 'undefined' && navigator.platform ? `${navigator.platform} browser` : 'Browser device';
}

async function syncBatch(userId: string) {
  const database = getLocalDatabase();
  const deviceId = getSyncDeviceId(userId);
  const candidates = await pendingOperations(userId, 50);
  const operations = selectSyncBatch(candidates, deviceId);
  if (!operations.length) return { sent: 0, acked: 0, failed: 0 };
  const startedAt = Date.now();
  await database.transaction('rw', database.outbox, async () => {
    for (const operation of operations) {
      const current = await database.outbox.get(operation.operationId);
      if (current?.status === 'pending') await database.outbox.update(operation.operationId, { status: 'syncing', syncStartedAt: startedAt });
    }
  });
  try {
    const response = await fetch('/api/sync/push', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, credentials: 'same-origin',
      body: JSON.stringify({ deviceId, operations: operations.map(({ operationId, createdByUserId, schemaVersion, kind, divisionId, payload }) => ({ operationId, createdByUserId, schemaVersion, kind, divisionId, payload })) })
    });
    if (!response.ok) {
      if (response.status === 401 || response.status === 403) registeredDevices.delete(userId);
      if (response.status === 403) {
        const body = await response.json().catch(() => ({})) as { error?: string };
        signalDeviceAccess(body.error || 'This device is not authorized to sync. Ask an owner to review device access.');
      } else if (response.status === 401) {
        signalDeviceAccess('Sign in online again to synchronize saved changes.');
      }
      throw new Error(response.status === 401 ? 'Sign in again to sync saved changes.' : 'Saved changes could not sync yet.');
    }
    const result = await response.json() as { results?: PushResult[] };
    if (!Array.isArray(result.results)) throw new Error('Invalid sync response.');
    let acked = 0, failed = 0;
    const known = new Set<string>();
    const expected = new Map(operations.map(operation => [operation.operationId, operation]));
    const retries = new Map<string, string>();
    for (const item of result.results) {
      const operation = expected.get(item.operationId);
      if (!operation || known.has(item.operationId)) continue;
      if (item.status === 'retry' || (item.status === 'acked' && (
        (operation.kind === 'sale.create' && !item.sale?.invoiceNumber) ||
        (operation.kind === 'business.settings' && (!Number.isSafeInteger(item.settings?.revision) || item.settings!.revision < 1))
      ))) {
        retries.set(item.operationId, item.error || (operation.kind === 'business.settings' ? 'Waiting for the server to confirm Settings.' : 'Waiting for the server to confirm this sale.'));
        continue;
      }
      known.add(item.operationId);
      if (item.status === 'acked') {
        await acknowledgeOperation(userId, item.operationId, item.sale || item.purchase || item.payment || item.transfer || item.adjustment || item.farm || item.product || item.productImport || item.serviceJob || item.serviceMaterial || item.saleReturn || item.purchaseReturn || item.settings);
        acked++;
        if (operation.kind === 'sale.create' && item.sale?.invoiceNumber) {
          window.dispatchEvent(new CustomEvent('bw-shop-sale-posted', { detail: { userId, saleId: item.operationId, invoiceNumber: item.sale.invoiceNumber } }));
        }
      } else if (item.status === 'conflict') { await markOperationConflicted(userId, item.operationId, item.error || 'Resolve this conflict before syncing.'); failed++; }
      else { await markOperationRejected(userId, item.operationId, item.error || 'The server rejected this operation.'); failed++; }
    }
    for (const operation of operations) if (!known.has(operation.operationId)) {
      const attempts = operation.attempts + 1;
      const lastError = retries.get(operation.operationId);
      await database.outbox.update(operation.operationId, { status: 'pending', syncStartedAt: undefined, attempts, nextAttemptAt: Date.now() + Math.min(30_000 * (2 ** Math.min(attempts, 6)), 30 * 60_000), ...(lastError ? { lastError } : {}) });
    }
    window.dispatchEvent(new CustomEvent('bw-local-data-updated'));
    return { sent: operations.length, acked, failed };
  } catch {
    await database.transaction('rw', database.outbox, async () => {
      for (const operation of operations) {
        const current = await database.outbox.get(operation.operationId);
        if (current?.status === 'syncing') {
          const attempts = current.attempts + 1;
          await database.outbox.update(operation.operationId, { status: 'pending', syncStartedAt: undefined, attempts, nextAttemptAt: Date.now() + Math.min(30_000 * (2 ** Math.min(attempts, 6)), 30 * 60_000), lastError: 'Connection unavailable; change is saved on this device.' });
        }
      }
    });
    window.dispatchEvent(new CustomEvent('bw-local-data-updated'));
    return { sent: operations.length, acked: 0, failed: operations.length };
  }
}

type PullPage = { entities?: RemoteSyncEntity[]; nextCursor?: string | null; pullCursor?: string | null; done?: boolean; cursor?: string };
type SyncResult = { sent: number; acked: number; failed: number; pulled: number };
const emptyResult = (): SyncResult => ({ sent: 0, acked: 0, failed: 0, pulled: 0 });

async function savePullPage(userId: string, page: PullPage) {
  if (!Array.isArray(page.entities) || page.entities.length > 50) throw new Error('Invalid cloud sync page.');
  const applied = await applyRemoteSyncPage(userId, page.entities, {
    ...(page.nextCursor !== undefined ? { bootstrapCursor: page.nextCursor } : {}),
    ...(page.pullCursor !== undefined ? { pullCursor: page.pullCursor } : page.cursor !== undefined ? { pullCursor: page.cursor } : {})
  });
  const business = page.entities.find(entity => entity.collection === 'business_config' && entity.id === 'main');
  if (business && typeof business.data.name === 'string' && business.data.settings && typeof business.data.settings === 'object') {
    window.dispatchEvent(new CustomEvent('bw-business-settings-updated', { detail: { name: business.data.name, settings: business.data.settings } }));
  }
  return applied;
}

async function bootstrapCloudData(userId: string): Promise<number> {
  const database = getLocalDatabase();
  const deviceId = getSyncDeviceId(userId);
  const bootstrapKey = syncMetadataKeyForUser(userId, 'bootstrap-cursor');
  const pullKey = syncMetadataKeyForUser(userId, 'pull-cursor');
  let bootstrapCursor = (await database.metadata.get(bootstrapKey))?.value;
  let pulled = 0;
  for (let pageNumber = 0; pageNumber < 5; pageNumber++) {
    const response = await fetch('/api/sync/bootstrap', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, credentials: 'same-origin',
      body: JSON.stringify({ deviceId, ...(typeof bootstrapCursor === 'string' ? { cursor: bootstrapCursor } : {}) })
    });
    if (response.status === 409 && typeof bootstrapCursor === 'string') {
      await clearRemoteSyncCache(userId);
      bootstrapCursor = undefined;
      pageNumber--;
      continue;
    }
    if (!response.ok) return pulled;
    const page = await response.json() as PullPage;
    pulled += await savePullPage(userId, page);
    bootstrapCursor = page.nextCursor || undefined;
    if (page.done && page.pullCursor) {
      await database.metadata.delete(bootstrapKey);
      await database.metadata.put({ key: pullKey, value: page.pullCursor, updatedAt: Date.now() });
      break;
    }
  }
  return pulled;
}

async function pullCloudData(userId: string, role: string): Promise<number> {
  await prepareUserSync(userId, role);
  const database = getLocalDatabase();
  const pullKey = syncMetadataKeyForUser(userId, 'pull-cursor');
  const bootstrapKey = syncMetadataKeyForUser(userId, 'bootstrap-cursor');
  const savedBootstrap = await database.metadata.get(bootstrapKey);
  if (savedBootstrap?.value) return bootstrapCloudData(userId);
  const savedPull = await database.metadata.get(pullKey);
  if (typeof savedPull?.value !== 'string') {
    await clearRemoteSyncCache(userId);
    return bootstrapCloudData(userId);
  }

  const response = await fetch('/api/sync/pull', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, credentials: 'same-origin',
    body: JSON.stringify({ deviceId: getSyncDeviceId(userId), cursor: savedPull.value, limit: 50 })
  });
  if (response.status === 409) {
    await clearRemoteSyncCache(userId);
    return bootstrapCloudData(userId);
  }
  if (!response.ok) {
    if (response.status === 401 || response.status === 403) registeredDevices.delete(userId);
    if (response.status === 401) signalDeviceAccess('Sign in online again to synchronize saved changes.');
    else if (response.status === 403) {
      const body = await response.json().catch(() => ({})) as { error?: string };
      signalDeviceAccess(body.error || 'This device is not authorized to sync. Ask an owner to review device access.');
    }
    return 0;
  }
  const page = await response.json() as PullPage;
  if (!page.cursor) throw new Error('Invalid cloud pull cursor.');
  return savePullPage(userId, page);
}

const deviceRegistrations = new Map<string, Promise<{ registered: boolean; message: string }>>();

export function ensureSyncDeviceRegistered(userId: string): Promise<{ registered: boolean; message: string }> {
  const deviceId = getSyncDeviceId(userId);
  if (registeredDevices.get(userId) === deviceId) return Promise.resolve({ registered: true, message: '' });
  const existing = deviceRegistrations.get(userId);
  if (existing) return existing;
  const task = (async () => {
    try {
      const response = await fetch('/api/sync/devices/register', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, credentials: 'same-origin',
        body: JSON.stringify({ deviceId, label: getSyncDeviceLabel() })
      });
      if (!response.ok) {
        const body = await response.json().catch(() => ({})) as { error?: string };
        const message = response.status === 401 ? 'Sign in online again to synchronize saved changes.'
          : body.error || 'This browser could not register for synchronization.';
        if ([401, 403, 409].includes(response.status)) signalDeviceAccess(message);
        return { registered: false, message };
      }
      registeredDevices.set(userId, deviceId);
      signalDeviceAccess(null);
      return { registered: true, message: '' };
    } catch {
      return { registered: false, message: 'Could not reach the server to verify this browser.' };
    }
  })().finally(() => deviceRegistrations.delete(userId));
  deviceRegistrations.set(userId, task);
  return task;
}

async function runSync(userId: string, role?: string): Promise<SyncResult> {
  if (!(await ensureSyncDeviceRegistered(userId)).registered) return emptyResult();
  if (role) await prepareUserSync(userId, role);
  const pushed = await syncBatch(userId);
  let pulled = 0;
  if (role) {
    try { pulled = await pullCloudData(userId, role); } catch { pulled = 0; }
  }
  if (pushed.acked || pulled) window.dispatchEvent(new CustomEvent('bw-local-data-updated'));
  return { ...pushed, pulled };
}

export function syncPendingOperations(userId: string, role?: string): Promise<SyncResult> {
  if (!userId) return Promise.resolve(emptyResult());
  if (typeof navigator !== 'undefined' && !navigator.onLine) return Promise.resolve(emptyResult());
  const key = userId;
  const existing = currentSync.get(key);
  if (existing) return existing;
  const nav = typeof navigator === 'undefined' ? undefined : navigator as Navigator & { locks?: LockManager };
  const run = () => runSync(userId, role);
  const locked = nav?.locks?.request<Promise<SyncResult>>(`bw-sync:${key}`, { mode: 'exclusive', ifAvailable: true }, lock => lock ? run() : Promise.resolve(emptyResult())).then(result => result);
  const task: Promise<SyncResult> = (locked || run())
    .catch(() => emptyResult()).finally(() => { currentSync.delete(key); });
  currentSync.set(key, task);
  return task;
}
