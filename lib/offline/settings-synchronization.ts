'use client';

import { getLocalDatabase, syncMetadataKeyForUser } from './database';

export const settingsAcknowledgementKey = (userId: string) => syncMetadataKeyForUser(userId, 'settings-acknowledgement');

export type SettingsSynchronization = { state: 'idle' | 'pending' | 'acknowledged' | 'conflict' | 'rejected'; revision?: number; reason?: string };

/** An absent outbox entry alone is not evidence of an acknowledgement. */
export async function readSettingsSynchronization(userId: string, operationId?: string): Promise<SettingsSynchronization> {
  const database = getLocalDatabase();
  const entries = await database.outbox.where('createdByUserId').equals(userId).filter(row => row.kind === 'business.settings').toArray();
  const relevant = operationId ? entries.find(row => row.operationId === operationId) : entries.sort((a, b) => b.createdAt - a.createdAt)[0];
  if (relevant) return relevant.status === 'conflict' || relevant.status === 'rejected'
    ? { state: relevant.status, reason: relevant.lastError }
    : { state: 'pending' };

  const row = await database.metadata.get(settingsAcknowledgementKey(userId));
  const receipt = row?.value as { operationId?: string; revision?: number } | undefined;
  if (typeof receipt?.operationId !== 'string' || (operationId && receipt.operationId !== operationId)
    || typeof receipt.revision !== 'number' || !Number.isSafeInteger(receipt.revision)) return { state: 'idle' };
  return { state: 'acknowledged', revision: receipt.revision };
}
