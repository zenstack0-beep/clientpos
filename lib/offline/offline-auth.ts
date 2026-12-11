'use client';

import { getLocalDatabase } from './database';

export type OfflineProfile = { id: string; username: string; name: string; role: string };

const activeProfileKey = 'offline-profile:active';

function isOfflineProfile(value: unknown): value is OfflineProfile {
  if (!value || typeof value !== 'object') return false;
  const profile = value as Partial<OfflineProfile>;
  return typeof profile.id === 'string' && profile.id.length > 0
    && typeof profile.username === 'string' && typeof profile.name === 'string'
    && typeof profile.role === 'string';
}

/** Cache only the profile from a successful online login; never persist the password. */
export async function saveOfflineProfile(profile: OfflineProfile): Promise<void> {
  if (!isOfflineProfile(profile)) throw new Error('Offline workspace could not be prepared.');
  const database = getLocalDatabase();
  await database.open();
  const activeProfile = { id: profile.id, username: profile.username, name: profile.name, role: profile.role };
  await database.metadata.put({ key: activeProfileKey, value: activeProfile, updatedAt: Date.now() });
  // Remove verifier records created by earlier builds. They are not used by automatic offline mode.
  await database.metadata.where('key').startsWith('offline-profile:').and(row => row.key !== activeProfileKey).delete();
}

export async function getActiveOfflineProfile(): Promise<OfflineProfile | null> {
  const database = getLocalDatabase();
  await database.open();
  const entry = await database.metadata.get(activeProfileKey);
  return isOfflineProfile(entry?.value) ? entry.value : null;
}

export async function clearActiveOfflineProfile(): Promise<void> {
  const database = getLocalDatabase();
  await database.open();
  await database.metadata.delete(activeProfileKey);
}
