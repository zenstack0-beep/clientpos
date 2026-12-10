import { randomUUID } from 'node:crypto';
import { NextResponse } from 'next/server';
import { getAuthenticatedUser } from '@/lib/auth/current-user';
import { hasPermission } from '@/lib/auth/permissions';
import { passwordHash } from '@/lib/security/password';
import { userCreateSchema } from '@/lib/validation/auth';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

function originAllowed(request: Request) {
  const origin = request.headers.get('origin');
  if (!origin) return true;
  try { return new URL(origin).host === new URL(request.url).host; } catch { return false; }
}

export async function GET() {
  const context = await getAuthenticatedUser();
  if (!context) return NextResponse.json({ error: 'Please sign in again.' }, { status: 401 });
  if (!hasPermission(context.user.role, 'users.manage')) return NextResponse.json({ error: 'You do not have permission to manage users.' }, { status: 403 });
  const users = await context.database.collection('users').find({}, {
    projection: { _id: 0, id: 1, name: 1, username: 1, role: 1, active: 1, createdAt: 1 }, sort: { name: 1 }, limit: 500
  }).toArray();
  return NextResponse.json({ users }, { headers: { 'Cache-Control': 'no-store' } });
}

export async function POST(request: Request) {
  if (!originAllowed(request)) return NextResponse.json({ error: 'Cross-origin request rejected.' }, { status: 403 });
  const context = await getAuthenticatedUser();
  if (!context) return NextResponse.json({ error: 'Please sign in again.' }, { status: 401 });
  if (!hasPermission(context.user.role, 'users.manage')) return NextResponse.json({ error: 'You do not have permission to manage users.' }, { status: 403 });
  const raw = await request.text();
  if (Buffer.byteLength(raw) > 8_192) return NextResponse.json({ error: 'User request is too large.' }, { status: 413 });
  let body: unknown = null;
  try { body = JSON.parse(raw); } catch { /* schema returns a safe error below */ }
  const parsed = userCreateSchema.safeParse(body);
  if (!parsed.success) return NextResponse.json({ error: 'Enter a valid name, username, password of at least 12 characters, and role.' }, { status: 400 });
  const now = new Date(), user = {
    id: randomUUID(), name: parsed.data.name, username: parsed.data.username, usernameNormalized: parsed.data.username,
    hash: await passwordHash(parsed.data.password), role: parsed.data.role, active: true, sessionVersion: 0,
    createdByUserId: context.user.id, createdAt: now, updatedAt: now
  };
  try { await context.database.collection('users').insertOne(user); }
  catch (error) {
    if ((error as { code?: number }).code === 11000) return NextResponse.json({ error: 'That username is already in use.' }, { status: 409 });
    throw error;
  }
  const { hash: _hash, ...safeUser } = user;
  return NextResponse.json({ user: safeUser }, { status: 201, headers: { 'Cache-Control': 'no-store' } });
}
