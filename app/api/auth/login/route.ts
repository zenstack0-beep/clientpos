import { NextResponse } from 'next/server';
import { randomBytes } from 'node:crypto';
import { getDatabase } from '@/lib/database/client';
import { passwordHash, passwordMatches } from '@/lib/security/password';
import { writeSession } from '@/lib/security/session';
import { initializeFirstWorkspace } from '@/lib/auth/initial-workspace';
import { matchesEnvironmentOwnerCredentials, readEnvironmentOwnerCredentials } from '@/lib/auth/environment-owner';
import { authAllowed, rateLimitIdentity } from '@/lib/security/rate-limit';
import { loginSchema } from '@/lib/validation/auth';

export const runtime = 'nodejs';
const dummyHash = passwordHash(randomBytes(32).toString('hex'));

export async function POST(request: Request) {
  const parsed = loginSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: 'Invalid username or password.' }, { status: 400 });
  const database = await getDatabase();
  if (!await authAllowed(rateLimitIdentity(parsed.data.username))) return NextResponse.json({ error: 'Too many attempts. Wait a minute and try again.' }, { status: 429, headers: { 'Retry-After': '60', 'Cache-Control': 'no-store' } });
  const users = database.collection('users');
  let user = await users.findOne<{ id: string; username: string; name: string; role: string; active: boolean; hash: string; sessionVersion: number }>({ usernameNormalized: parsed.data.username, active: true });
  if (!user) {
    const configuredOwner = readEnvironmentOwnerCredentials();
    if (configuredOwner && matchesEnvironmentOwnerCredentials(parsed.data, configuredOwner)) {
      try {
        user = await initializeFirstWorkspace(database, {
          name: configuredOwner.name, username: configuredOwner.username, password: configuredOwner.password,
          businessName: 'Blue Water Aquarium'
        });
        if (!user) user = await users.findOne<{ id: string; username: string; name: string; role: string; active: boolean; hash: string; sessionVersion: number }>({ usernameNormalized: parsed.data.username, active: true });
      } catch {
        return NextResponse.json({ error: 'First-owner setup could not be completed. Check server configuration and retry.' }, { status: 503, headers: { 'Cache-Control': 'no-store' } });
      }
    }
  }
  if (!user) { await passwordMatches(parsed.data.password, await dummyHash); return NextResponse.json({ error: 'Invalid username or password.' }, { status: 401 }); }
  if (!await passwordMatches(parsed.data.password, user.hash)) return NextResponse.json({ error: 'Invalid username or password.' }, { status: 401 });
  await writeSession(user);
  return NextResponse.json({ user: { id: user.id, username: user.username, name: user.name, role: user.role } }, { headers: { 'Cache-Control': 'no-store' } });
}
