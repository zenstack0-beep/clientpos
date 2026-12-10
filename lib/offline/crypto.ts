'use client';

import { getLocalDatabase } from './database';

const KEY_ID = 'offline-data-key';

function encode(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(binary);
}

function decode(value: string): Uint8Array {
  const binary = atob(value), bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

function toArrayBuffer(bytes: Uint8Array): ArrayBuffer {
  const buffer = new ArrayBuffer(bytes.byteLength);
  new Uint8Array(buffer).set(bytes);
  return buffer;
}

async function deviceKey(): Promise<CryptoKey> {
  if (!globalThis.crypto?.subtle) throw new Error('Encrypted offline storage is not available in this browser.');
  const database = getLocalDatabase();
  const existing = await database.deviceKeys.get(KEY_ID);
  if (existing) return existing.key;
  const generated = await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
  try { await database.deviceKeys.add({ id: KEY_ID, key: generated, createdAt: Date.now() }); return generated; }
  catch { const winner = await database.deviceKeys.get(KEY_ID); if (winner) return winner.key; throw new Error('Could not initialize encrypted offline storage.'); }
}

export async function encryptPayload(value: Record<string, unknown>) {
  const key = await deviceKey(), iv = crypto.getRandomValues(new Uint8Array(12));
  const plaintext = new TextEncoder().encode(JSON.stringify(value));
  const ciphertext = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, plaintext);
  return { iv: encode(iv), ciphertext: encode(new Uint8Array(ciphertext)) };
}

export async function decryptPayload<T extends Record<string, unknown>>(value: { iv: string; ciphertext: string }): Promise<T> {
  const key = await deviceKey();
  const plaintext = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: toArrayBuffer(decode(value.iv)) }, key, toArrayBuffer(decode(value.ciphertext)));
  return JSON.parse(new TextDecoder().decode(plaintext)) as T;
}
