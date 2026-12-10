import { NextResponse } from 'next/server';
import { getDatabase } from '@/lib/database/client';
import { readSession } from '@/lib/security/session';

export const runtime = 'nodejs';

export async function GET() {
  const session = await readSession();
  if (!session) return NextResponse.json({ authenticated: false }, { status: 401, headers: { 'Cache-Control': 'no-store' } });
  const user = await getDatabase().then(database => database.collection('users').findOne<{ id: string; name: string; username: string; role: string; active: boolean; sessionVersion: number }>({ id: session.sub, active: true }, { projection: { _id: 0, id: 1, name: 1, username: 1, role: 1, active: 1, sessionVersion: 1 } }));
  if (!user || (user.sessionVersion || 0) !== session.ver) return NextResponse.json({ authenticated: false }, { status: 401, headers: { 'Cache-Control': 'no-store' } });
  return NextResponse.json({ authenticated: true, user: { id: user.id, name: user.name, username: user.username, role: user.role } }, { headers: { 'Cache-Control': 'no-store' } });
}
