import { createHash } from 'node:crypto';
import { getDatabase } from '@/lib/database/client';

const windowMs = 60_000;
const maxAttempts = 20;

export async function authAllowed(identity: string, now = Date.now()): Promise<boolean> {
  const bucket = Math.floor(now / windowMs);
  const key = createHash('sha256').update(`${identity}:${bucket}`).digest('hex');
  const database = await getDatabase();
  const attempts = database.collection<{ _id: string; count: number; expiresAt: Date }>('auth_attempts');
  await attempts.updateOne({ _id: key }, { $inc: { count: 1 }, $setOnInsert: { expiresAt: new Date((bucket + 2) * windowMs) } }, { upsert: true });
  const row = await attempts.findOne<{ count: number }>({ _id: key }, { projection: { count: 1 } });
  return (row?.count || 0) <= maxAttempts;
}

export function rateLimitIdentity(username: string): string {
  return username.trim().toLowerCase();
}
