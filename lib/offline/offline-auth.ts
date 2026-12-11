'use client';

import { getLocalDatabase } from './database';

const OFFLINE_KDF_ITERATIONS = 210_000;

export type OfflineProfile = { id: string; username: string; name: string; role: string };
type SavedOfflineProfile = OfflineProfile & { salt: string; verifier: string; iterations: number };

const profileKey = (username: string) => `offline-profile:${username.trim().toLowerCase()}`;

function toBase64(bytes: Uint8Array): string {
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary);
}

function fromBase64(value: string): Uint8Array {
  return Uint8Array.from(atob(value), character => character.charCodeAt(0));
}

async function deriveVerifier(password: string, salt: Uint8Array, iterations: number): Promise<string> {
  const material = await crypto.subtle.importKey('raw', new TextEncoder().encode(password) as unknown as BufferSource, 'PBKDF2', false, ['deriveBits']);
  const derived = await crypto.subtle.deriveBits({ name: 'PBKDF2', salt: salt as unknown as BufferSource, iterations, hash: 'SHA-256' }, material, 256);
  return toBase64(new Uint8Array(derived));
}

export async function saveOfflineProfile(profile: OfflineProfile, password: string): Promise<void> {
  if (!profile.id || !profile.username || !password) throw new Error('Offline access could not be prepared.');
  const database = getLocalDatabase();
  await database.open();
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const saved: SavedOfflineProfile = {
    ...profile,
    username: profile.username.trim(),
    salt: toBase64(salt),
    verifier: await deriveVerifier(password, salt, OFFLINE_KDF_ITERATIONS),
    iterations: OFFLINE_KDF_ITERATIONS
  };
  await database.metadata.put({ key: profileKey(profile.username), value: saved, updatedAt: Date.now() });
}

export async function verifyOfflineProfile(username: string, password: string): Promise<OfflineProfile | null> {
  if (!username.trim() || !password) return null;
  const database = getLocalDatabase();
  await database.open();
  const entry = await database.metadata.get(profileKey(username));
  if (!entry || !entry.value || typeof entry.value !== 'object') return null;
  const saved = entry.value as Partial<SavedOfflineProfile>;
  if (typeof saved.id !== 'string' || typeof saved.username !== 'string' || typeof saved.name !== 'string' || typeof saved.role !== 'string' || typeof saved.salt !== 'string' || typeof saved.verifier !== 'string' || typeof saved.iterations !== 'number') return null;
  const actual = await deriveVerifier(password, fromBase64(saved.salt), saved.iterations);
  const expectedBytes = fromBase64(saved.verifier), actualBytes = fromBase64(actual);
  if (expectedBytes.length !== actualBytes.length) return null;
  let difference = 0;
  for (let index = 0; index < expectedBytes.length; index++) difference |= expectedBytes[index] ^ actualBytes[index];
  return difference === 0 ? { id: saved.id, username: saved.username, name: saved.name, role: saved.role } : null;
}
