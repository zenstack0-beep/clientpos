import { NextResponse } from 'next/server';
import { getAuthenticatedUser } from '@/lib/auth/current-user';
import { hasPermission } from '@/lib/auth/permissions';
import { userUpdateSchema } from '@/lib/validation/auth';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

function originAllowed(request: Request) {
  const origin = request.headers.get('origin');
  if (!origin) return true;
  try { return new URL(origin).host === new URL(request.url).host; } catch { return false; }
}

export async function PATCH(request: Request, { params }: { params: Promise<{ userId: string }> }) {
  if (!originAllowed(request)) return NextResponse.json({ error: 'Cross-origin request rejected.' }, { status: 403 });
  const context = await getAuthenticatedUser();
  if (!context) return NextResponse.json({ error: 'Please sign in again.' }, { status: 401 });
  if (!hasPermission(context.user.role, 'users.manage')) return NextResponse.json({ error: 'You do not have permission to manage users.' }, { status: 403 });
  const { userId } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(userId)) return NextResponse.json({ error: 'User was not found.' }, { status: 404 });
  if (userId === context.user.id) return NextResponse.json({ error: 'Use another owner account to change your own access.' }, { status: 409 });
  const raw = await request.text();
  if (Buffer.byteLength(raw) > 2_048) return NextResponse.json({ error: 'User request is too large.' }, { status: 413 });
  let body: unknown = null;
  try { body = JSON.parse(raw); } catch { /* schema returns a safe error below */ }
  const parsed = userUpdateSchema.safeParse(body);
  if (!parsed.success) return NextResponse.json({ error: 'Choose a valid role or account status.' }, { status: 400 });

  const users = context.database.collection<{ id: string; name: string; username: string; role: string; active: boolean; sessionVersion: number; createdAt: Date }>('users');
  const session = context.database.client.startSession();
  let result: Record<string, unknown> | undefined;
  let errorMessage = '';
  try {
    await session.withTransaction(async () => {
      const lock = await context.database.collection<{ _id: string; revision: number; updatedAt?: Date }>('system_locks').updateOne(
        { _id: 'user-administration' }, { $inc: { revision: 1 }, $set: { updatedAt: new Date() } }, { session }
      );
      if (lock.matchedCount !== 1) throw new Error('USER_ADMINISTRATION_NOT_INITIALIZED');
      const target = await users.findOne({ id: userId }, { session, projection: { _id: 0, id: 1, name: 1, username: 1, role: 1, active: 1, sessionVersion: 1, createdAt: 1 } });
      if (!target) throw new Error('USER_NOT_FOUND');
      const nextRole = parsed.data.role ?? target.role;
      const nextActive = parsed.data.active ?? target.active;
      if (target.role === 'owner' && target.active && (nextRole !== 'owner' || !nextActive)) {
        const activeOwners = await users.countDocuments({ role: 'owner', active: true }, { session });
        if (activeOwners <= 1) throw new Error('LAST_ACTIVE_OWNER');
      }
      const now = new Date();
      await users.updateOne({ id: userId }, {
        $set: { role: nextRole, active: nextActive, updatedAt: now }, $inc: { sessionVersion: 1 }
      }, { session });
      result = { ...target, role: nextRole, active: nextActive, sessionVersion: (target.sessionVersion || 0) + 1, updatedAt: now };
    });
  } catch (error) {
    errorMessage = (error as Error).message;
  } finally { await session.endSession(); }

  if (errorMessage === 'USER_NOT_FOUND') return NextResponse.json({ error: 'User was not found.' }, { status: 404 });
  if (errorMessage === 'LAST_ACTIVE_OWNER') return NextResponse.json({ error: 'At least one active owner account must remain.' }, { status: 409 });
  if (errorMessage === 'USER_ADMINISTRATION_NOT_INITIALIZED') return NextResponse.json({ error: 'User administration is not initialized.' }, { status: 503 });
  if (errorMessage) throw new Error('Unable to update staff access.');
  return NextResponse.json({ user: result }, { headers: { 'Cache-Control': 'no-store' } });
}
