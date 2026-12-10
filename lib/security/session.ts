import { createHmac, timingSafeEqual } from 'node:crypto';
import { cookies } from 'next/headers';

const COOKIE = 'bw_session';
const ttlSeconds = 60 * 60 * 12;
type Session = { sub: string; role: string; ver: number; exp: number };

function secret(): string {
  const value = process.env.AUTH_SECRET;
  if (!value || value.length < 32) throw new Error('AUTH_SECRET must be configured with at least 32 characters.');
  return value;
}
function signature(value: string): string { return createHmac('sha256', secret()).update(value).digest('base64url'); }

export async function writeSession(user: { id: string; role: string; sessionVersion?: number }) {
  const now = Math.floor(Date.now() / 1000);
  const body = Buffer.from(JSON.stringify({ sub: user.id, role: user.role, ver: user.sessionVersion || 0, exp: now + ttlSeconds } satisfies Session)).toString('base64url');
  const jar = await cookies();
  jar.set(COOKIE, `${body}.${signature(body)}`, { httpOnly: true, secure: process.env.NODE_ENV === 'production', sameSite: 'strict', path: '/', maxAge: ttlSeconds });
}

export async function readSession(): Promise<Session | null> {
  const raw = (await cookies()).get(COOKIE)?.value;
  if (!raw) return null;
  const [body, supplied, extra] = raw.split('.');
  if (!body || !supplied || extra) return null;
  try {
    const expected = Buffer.from(signature(body));
    const actual = Buffer.from(supplied);
    if (expected.length !== actual.length || !timingSafeEqual(expected, actual)) return null;
    const session = JSON.parse(Buffer.from(body, 'base64url').toString()) as Session;
    if (!session.sub || !session.role || !Number.isInteger(session.ver) || session.exp <= Date.now() / 1000) return null;
    return session;
  } catch { return null; }
}

export async function clearSession() {
  (await cookies()).set(COOKIE, '', { httpOnly: true, secure: process.env.NODE_ENV === 'production', sameSite: 'strict', path: '/', maxAge: 0 });
}
