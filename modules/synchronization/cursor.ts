import { createHmac, timingSafeEqual } from 'node:crypto';
import { BSON, type Timestamp } from 'mongodb';

type CursorBase = {
  version: 1;
  userId: string;
  role: string;
  deviceId: string;
  issuedAt: number;
  expiresAt: number;
};

export type BootstrapCursor = CursorBase & {
  purpose: 'bootstrap';
  watermark: Timestamp;
  collectionIndex: number;
  lastId?: unknown;
};

export type PullCursor = CursorBase & {
  purpose: 'pull';
  watermark: Timestamp;
  resumeToken?: unknown;
};

export type SyncCursor = BootstrapCursor | PullCursor;
export type ExpectedCursorContext = { purpose: SyncCursor['purpose']; userId: string; role: string; deviceId: string };

const cursorLifetimeMs = 7 * 24 * 60 * 60 * 1000;

function secret() {
  const value = process.env.AUTH_SECRET;
  if (!value || value.length < 32) throw new Error('AUTH_SECRET must be configured with at least 32 characters.');
  return value;
}

export function encodeSyncCursor(claims: Omit<BootstrapCursor, 'version' | 'issuedAt' | 'expiresAt'> | Omit<PullCursor, 'version' | 'issuedAt' | 'expiresAt'>): string {
  const now = Date.now();
  const body = BSON.EJSON.stringify({ ...claims, version: 1, issuedAt: now, expiresAt: now + cursorLifetimeMs }, { relaxed: true });
  const encoded = Buffer.from(body).toString('base64url');
  const signature = createHmac('sha256', secret()).update(encoded).digest('base64url');
  return `${encoded}.${signature}`;
}

export function decodeSyncCursor(token: string, expected: ExpectedCursorContext): SyncCursor {
  if (token.length > 8192) throw new Error('CURSOR_INVALID');
  const [encoded, suppliedSignature, extra] = token.split('.');
  if (!encoded || !suppliedSignature || extra) throw new Error('CURSOR_INVALID');
  let supplied: Buffer;
  try { supplied = Buffer.from(suppliedSignature, 'base64url'); } catch { throw new Error('CURSOR_INVALID'); }
  const actual = createHmac('sha256', secret()).update(encoded).digest();
  if (actual.length !== supplied.length || !timingSafeEqual(actual, supplied)) throw new Error('CURSOR_INVALID');

  let claims: unknown;
  try { claims = BSON.EJSON.parse(Buffer.from(encoded, 'base64url').toString('utf8'), { relaxed: true }); }
  catch { throw new Error('CURSOR_INVALID'); }
  if (!claims || typeof claims !== 'object') throw new Error('CURSOR_INVALID');
  const value = claims as Partial<SyncCursor>;
  if (value.version !== 1 || value.purpose !== expected.purpose || typeof value.userId !== 'string' || typeof value.role !== 'string' || typeof value.deviceId !== 'string' || typeof value.issuedAt !== 'number' || typeof value.expiresAt !== 'number' || !value.watermark || (value.watermark as Timestamp)._bsontype !== 'Timestamp') throw new Error('CURSOR_INVALID');
  if (value.userId !== expected.userId || value.role !== expected.role || value.deviceId !== expected.deviceId) throw new Error('CURSOR_CONTEXT_CHANGED');
  if (value.expiresAt <= Date.now()) throw new Error('CURSOR_EXPIRED');
  if (value.purpose === 'bootstrap' && (!Number.isInteger(value.collectionIndex) || (value.collectionIndex as number) < 0)) throw new Error('CURSOR_INVALID');
  return value as SyncCursor;
}

export function isChangeStreamHistoryError(error: unknown): boolean {
  const value = error as { code?: number; codeName?: string; message?: string } | null;
  return value?.code === 286 || value?.code === 136 || value?.codeName === 'ChangeStreamHistoryLost' || value?.codeName === 'ResumeTokenNotFound' || /resume token.*(not found|history lost)/i.test(value?.message || '');
}
