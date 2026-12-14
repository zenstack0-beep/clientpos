import 'fake-indexeddb/auto';
import { randomUUID } from 'node:crypto';
import { afterAll, describe, expect, it, vi } from 'vitest';
import { applyFarmMortality } from '@/modules/farm/batch-display';
import { saveServiceJobWithRecovery } from '@/modules/service/job-save-recovery';
import { readSettingsSynchronization } from '@/lib/offline/settings-synchronization';
import { getLocalDatabase } from '@/lib/offline/database';
import { acknowledgeOperation, commitOfflineOperation, markOperationConflicted } from '@/lib/offline/outbox';

describe('operations audit fixes', () => {
  afterAll(async () => { if (typeof window !== 'undefined') await getLocalDatabase().delete(); vi.unstubAllGlobals(); });
  it('updates status and quantity in one change after complete or partial mortality', () => {
    expect(applyFarmMortality({ id: 'pond-batch', remainingQuantity: '5', status: 'active' }, '5'))
      .toEqual({ id: 'pond-batch', remainingQuantity: '0', status: 'depleted' });
    expect(applyFarmMortality({ remainingQuantity: '5', status: 'active' }, '2'))
      .toEqual({ remainingQuantity: '3', status: 'active' });
  });

  it.each([500, 503, 408, 429, 200])('queues the identical command if HTTP %s gives no trusted confirmation', async code => {
    const command = { jobId: 'original-job', eventId: 'same-event', expectedRevision: 1 };
    const queued = vi.fn(async (_command: typeof command) => {});
    const send = vi.fn(async (_command: typeof command) => new Response('<html>Unconfirmed</html>', { status: code }));
    await expect(saveServiceJobWithRecovery(() => send(command), () => queued(command), command.jobId)).resolves.toEqual({ state: 'pending' });
    expect(send).toHaveBeenCalledExactlyOnceWith(command);
    expect(queued).toHaveBeenCalledExactlyOnceWith(command);
  });

  it('does not queue a definitive rejection or a correctly identified save', async () => {
    const queue = vi.fn(async () => {});
    await expect(saveServiceJobWithRecovery(() => Promise.resolve(Response.json({ error: 'Conflict' }, { status: 409 })), queue, 'job')).resolves.toEqual({ state: 'rejected', error: 'Conflict' });
    await expect(saveServiceJobWithRecovery(() => Promise.resolve(Response.json({ job: { id: 'job' } })), queue, 'job')).resolves.toEqual({ state: 'saved', job: { id: 'job' } });
    expect(queue).not.toHaveBeenCalled();
  });

  it('reports pending, server-acknowledged and conflicted Settings after reopening the local database view', async () => {
    vi.stubGlobal('window', new EventTarget());
    const userId = randomUUID();
    const anotherUserId = randomUUID();
    const first = randomUUID();
    const next = randomUUID();
    async function queue(operationId: string, revision: number) {
      await commitOfflineOperation({
        operation: { operationId, createdByUserId: userId, schemaVersion: 1, kind: 'business.settings', divisionId: 'system', payload: { recordId: 'main', baseRevision: revision - 1, businessName: 'QA Name', settings: {} } },
        projections: [{ collection: 'business_config', id: 'main', divisionId: 'system', serverRevision: 0, updatedAt: 0, data: { name: 'QA Name', settingsOperationId: operationId, revision } }]
      });
    }
    expect(await readSettingsSynchronization(userId, first)).toEqual({ state: 'idle' });
    await queue(first, 2);
    expect(await readSettingsSynchronization(userId)).toEqual({ state: 'pending' });
    expect(await readSettingsSynchronization(anotherUserId)).toEqual({ state: 'idle' });
    await acknowledgeOperation(userId, first, { revision: 2 });
    expect(await readSettingsSynchronization(userId)).toEqual({ state: 'acknowledged', revision: 2 });
    expect(await readSettingsSynchronization(userId, next)).toEqual({ state: 'idle' });
    await queue(next, 3);
    await markOperationConflicted(userId, next, 'Settings changed elsewhere.');
    expect(await readSettingsSynchronization(userId)).toEqual({ state: 'conflict', reason: 'Settings changed elsewhere.' });
  });
});
