'use client';

import { getLocalDatabase } from './database';
import { acknowledgeOperation, markOperationConflicted, markOperationRejected, pendingOperations } from './outbox';

type PushResult = { operationId: string; status: 'acked' | 'conflict' | 'rejected'; sale?: { invoiceNumber: string; totalAmount: string; dueAmount: string }; purchase?: { purchaseNumber: string; totalAmount: string; dueAmount: string }; payment?: { receiptNumber: string; amount: string; appliedAmount: string; advanceAmount: string }; transfer?: { transferNumber: string; quantity: string; totalCost: string }; adjustment?: { adjustmentNumber: string; quantityDelta: string; totalCost: string }; farm?: { recordId: string }; saleReturn?: { returnNumber: string; refundAmount: string }; purchaseReturn?: { returnNumber: string; refundAmount: string }; error?: string };
let currentSync: Promise<{ sent: number; acked: number; failed: number }> | null = null;

async function syncBatch() {
  if (typeof navigator === 'undefined' || !navigator.onLine) return { sent: 0, acked: 0, failed: 0 };
  const database = getLocalDatabase();
  const operations = await pendingOperations(50);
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
      body: JSON.stringify({ operations: operations.map(({ operationId, createdByUserId, schemaVersion, kind, divisionId, payload }) => ({ operationId, createdByUserId, schemaVersion, kind, divisionId, payload })) })
    });
    if (!response.ok) throw new Error(response.status === 401 ? 'Sign in again to sync saved changes.' : 'Saved changes could not sync yet.');
    const result = await response.json() as { results?: PushResult[] };
    if (!Array.isArray(result.results)) throw new Error('Invalid sync response.');
    let acked = 0, failed = 0;
    const known = new Set<string>();
    for (const item of result.results) {
      known.add(item.operationId);
      if (item.status === 'acked') { await acknowledgeOperation(item.operationId, item.sale || item.purchase || item.payment || item.transfer || item.adjustment || item.farm || item.saleReturn || item.purchaseReturn); acked++; }
      else if (item.status === 'conflict') { await markOperationConflicted(item.operationId, item.error || 'Resolve this conflict before syncing.'); failed++; }
      else { await markOperationRejected(item.operationId, item.error || 'The server rejected this operation.'); failed++; }
    }
    for (const operation of operations) if (!known.has(operation.operationId)) await database.outbox.update(operation.operationId, { status: 'pending', syncStartedAt: undefined, attempts: operation.attempts + 1 });
    window.dispatchEvent(new CustomEvent('bw-local-data-updated'));
    return { sent: operations.length, acked, failed };
  } catch {
    await database.transaction('rw', database.outbox, async () => {
      for (const operation of operations) {
        const current = await database.outbox.get(operation.operationId);
        if (current?.status === 'syncing') await database.outbox.update(operation.operationId, { status: 'pending', syncStartedAt: undefined, attempts: current.attempts + 1, lastError: 'Connection unavailable; change is saved on this device.' });
      }
    });
    window.dispatchEvent(new CustomEvent('bw-local-data-updated'));
    return { sent: operations.length, acked: 0, failed: operations.length };
  }
}

export function syncPendingOperations() {
  if (!currentSync) currentSync = syncBatch().finally(() => { currentSync = null; });
  return currentSync;
}
