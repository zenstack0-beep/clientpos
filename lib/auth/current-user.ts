import { cache } from 'react';
import { redirect } from 'next/navigation';
import { getDatabase } from '@/lib/database/client';
import { readSession } from '@/lib/security/session';

export async function getAuthenticatedUser() {
  const session = await readSession();
  if (!session) return null;
  const database = await getDatabase();
  const user = await database.collection('users').findOne<{ id: string; name: string; username: string; role: string; active: boolean; sessionVersion: number }>({ id: session.sub, active: true }, { projection: { _id: 0, id: 1, name: 1, username: 1, role: 1, active: 1, sessionVersion: 1 } });
  if (!user || (user.sessionVersion || 0) !== session.ver) return null;
  return { user, database };
}

export const requireUser = cache(async function requireUser() {
  const context = await getAuthenticatedUser();
  if (!context) redirect('/login');
  return context;
});
