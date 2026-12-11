import { NextResponse } from 'next/server';
import { z } from 'zod';
import { getAuthenticatedUser } from '@/lib/auth/current-user';
import { hasPermission } from '@/lib/auth/permissions';
import { requestCashSessionDeviceId } from '@/lib/security/cash-session-device';
import { reassignCashSessionDevice } from '@/modules/accounting/cash-sessions';
import { registerSyncDevice } from '@/modules/synchronization/devices';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
const command = z.object({ sessionId: z.string().uuid(), eventId: z.string().uuid(), expectedAssignment: z.string().uuid().nullable() }).strict();
const query = z.string().uuid();
const noCache = { 'Cache-Control': 'no-store' };
const response = (error: string, status: number) => NextResponse.json({ error }, { status, headers: noCache });

function sameOrigin(request: Request) {
  const origin = request.headers.get('origin');
  if (!origin) return false;
  try { return new URL(origin).origin === new URL(request.url).origin; } catch { return false; }
}

export async function GET(request: Request) {
  const context = await getAuthenticatedUser();
  if (!context) return response('Sign in to check your counter.', 401);
  if (!hasPermission(context.user.role, 'sales.create')) return response('You cannot use cash counters.', 403);
  const deviceId = requestCashSessionDeviceId(request);
  const sessionId = query.safeParse(new URL(request.url).searchParams.get('sessionId'));
  if (!sessionId.success || !deviceId) return response('Could not identify your counter or browser.', 400);
  const row = await context.database.collection<{ deviceId?: string; browserAssignmentEventId?: string }>('cash_sessions')
    .findOne({ id: sessionId.data, cashierUserId: context.user.id, status: 'open' }, { projection: { _id: 0, deviceId: 1, browserAssignmentEventId: 1 } });
  if (!row) return response('This counter is no longer open on your account.', 404);
  return NextResponse.json({ needsResume: !!row.deviceId && row.deviceId !== deviceId, expectedAssignment: row.browserAssignmentEventId ?? null }, { headers: noCache });
}

export async function POST(request: Request) {
  if (!sameOrigin(request)) return response('Open this counter from the Blue Water workspace.', 403);
  const context = await getAuthenticatedUser();
  if (!context) return response('Sign in again before continuing your counter.', 401);
  if (!hasPermission(context.user.role, 'sales.create')) return response('You cannot use cash counters.', 403);
  const deviceId = requestCashSessionDeviceId(request);
  const raw = await request.text();
  if (!deviceId || Buffer.byteLength(raw) > 2048) return response('Could not identify your counter or browser.', 400);
  let body: unknown;
  try { body = JSON.parse(raw); } catch { return response('Check the counter and try again.', 400); }
  const parsed = command.safeParse(body);
  if (!parsed.success) return response('Check the counter and try again.', 400);

  const input = parsed.data;
  const { user, database } = context;
  const own = await database.collection('cash_sessions').findOne({ id: input.sessionId, cashierUserId: user.id, status: 'open' }, { projection: { _id: 0, id: 1 } });
  if (!own) return response('This counter is no longer open on your account.', 409);
  const transaction = database.client.startSession();
  try {
    await registerSyncDevice(database, { deviceId, userId: user.id, label: 'Cash register browser' });
    await transaction.withTransaction(() => reassignCashSessionDevice(database, transaction, { ...user, deviceId }, {
      sessionId: input.sessionId, eventId: input.eventId, deviceId, reason: 'Cashier continued the open counter in this browser',
      resume: { expectedAssignment: input.expectedAssignment }
    }));
    return NextResponse.json({ resumed: true }, { headers: noCache });
  } catch (cause) {
    const code = cause instanceof Error ? cause.message : '';
    if (code === 'DEVICE_REVOKED' || code === 'DEVICE_ID_IN_USE' || code === 'CASH_SESSION_TARGET_DEVICE_UNAVAILABLE') {
      return response('This browser cannot use the counter. Ask the owner to check browser access.', 403);
    }
    if (code === 'CASH_SESSION_ASSIGNMENT_CHANGED' || code === 'CASH_SESSION_UNAVAILABLE') {
      return response('Your counter changed while you were here. Check it again before continuing.', 409);
    }
    if (code === 'CASH_SESSION_ASSIGNMENT_ID_CONFLICT') return response('That confirmation was already used. Check your counter again.', 409);
    return response('The counter could not be continued. Your cash totals were not changed.', 500);
  } finally { await transaction.endSession(); }
}
