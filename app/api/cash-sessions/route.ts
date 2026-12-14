import { NextResponse } from 'next/server';
import { z } from 'zod';
import { getAuthenticatedUser } from '@/lib/auth/current-user';
import { hasPermission } from '@/lib/auth/permissions';
import { requestCashSessionDeviceId } from '@/lib/security/cash-session-device';
import { authorizeSyncDevice, registerSyncDevice } from '@/modules/synchronization/devices';
import { approveCashSession, closeCashSession, openCashSession, recordCashEntry, reassignCashSessionDevice } from '@/modules/accounting/cash-sessions';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const money = z.string().regex(/^\d{1,12}(?:\.\d{1,2})?$/);
const actionSchema = z.discriminatedUnion('action', [
  z.object({ action: z.literal('open'), sessionId: z.string().uuid(), registerId: z.string().min(1).max(64), openingCash: money }).strict(),
  z.object({ action: z.literal('entry'), eventId: z.string().uuid(), sessionId: z.string().uuid(), kind: z.enum(['cash_in','cash_out','expense']), amount: money, note: z.string().trim().min(2).max(300) }).strict(),
  z.object({ action: z.literal('close'), closeEventId: z.string().uuid(), sessionId: z.string().uuid(), countedCash: money, expectedCashAtCount: z.string().regex(/^-?\d{1,12}(?:\.\d{1,2})?$/).optional(), note: z.string().trim().max(300).default('') }).strict(),
  z.object({ action: z.literal('reassign'), eventId: z.string().uuid(), sessionId: z.string().uuid(), deviceId: z.string().uuid(), reason: z.string().trim().min(5).max(300) }).strict(),
  z.object({ action: z.literal('approve'), sessionId: z.string().uuid() }).strict()
]);

function originAllowed(request: Request) {
  const origin = request.headers.get('origin');
  if (!origin) return true;
  try { return new URL(origin).host === new URL(request.url).host; } catch { return false; }
}

export async function GET() {
  const context = await getAuthenticatedUser();
  if (!context) return NextResponse.json({ error: 'Please sign in again.' }, { status: 401 });
  if (!hasPermission(context.user.role, 'sales.create')) return NextResponse.json({ error: 'You do not have permission to access cash sessions.' }, { status: 403 });
  const canReview = hasPermission(context.user.role, 'sales.refund');
  const [registers, activeSession, sessions] = await Promise.all([
    context.database.collection('cash_registers').find(canReview ? { active: true } : { active: true, divisionId: 'aquarium-shop' }, { projection: { _id: 0, id: 1, name: 1, divisionId: 1, locationId: 1 }, sort: { divisionId: 1, name: 1 } }).toArray(),
    context.database.collection('cash_sessions').findOne({ cashierUserId: context.user.id, status: 'open' }, { projection: { _id: 0, id: 1, registerId: 1, registerName: 1, divisionId: 1, locationId: 1, cashierUserId: 1, cashierName: 1, status: 1, openingCash: 1, cashSales: 1, cashReceipts: 1, cashPayments: 1, cashRefunds: 1, cashPurchaseRefunds: 1, cashIn: 1, cashOut: 1, cashExpenses: 1, openedAt: 1 } }),
    context.database.collection('cash_sessions').find(canReview ? {} : { cashierUserId: context.user.id }, { projection: { _id: 0, id: 1, divisionId: 1, registerName: 1, cashierUserId: 1, cashierName: 1, status: 1, openingCash: 1, cashSales: 1, cashReceipts: 1, cashPayments: 1, cashRefunds: 1, cashPurchaseRefunds: 1, cashIn: 1, cashOut: 1, cashExpenses: 1, expectedCash: 1, countedCash: 1, variance: 1, closingNote: 1, openedAt: 1, closedAt: 1, approvedAt: 1 }, sort: { openedAt: -1 }, limit: 100 }).toArray()
  ]);
  const safe = (row: Record<string, unknown>) => Object.fromEntries(Object.entries(row).map(([key, value]) => [key, value && typeof value === 'object' && 'toString' in value ? String(value) : value]));
  return NextResponse.json({ registers, activeSession: activeSession ? safe(activeSession) : null, sessions: sessions.map(safe), canReview, canMoveDrawer: hasPermission(context.user.role, 'cash.drawer.move') }, { headers: { 'Cache-Control': 'no-store' } });
}

export async function POST(request: Request) {
  if (!originAllowed(request)) return NextResponse.json({ error: 'Cross-origin request rejected.' }, { status: 403 });
  const context = await getAuthenticatedUser();
  if (!context) return NextResponse.json({ error: 'Please sign in again.' }, { status: 401 });
  const raw = await request.text();
  if (Buffer.byteLength(raw) > 4_096) return NextResponse.json({ error: 'Cash session request is too large.' }, { status: 413 });
  let body: unknown = null;
  try { body = JSON.parse(raw); } catch { /* schema below returns safe validation */ }
  const parsed = actionSchema.safeParse(body);
  if (!parsed.success) return NextResponse.json({ error: 'Check the cash session details and try again.' }, { status: 400 });
  if (parsed.data.action === 'approve') {
    if (!hasPermission(context.user.role, 'sales.refund')) return NextResponse.json({ error: 'Only a manager or owner can approve a cash difference.' }, { status: 403 });
  } else if (parsed.data.action === 'reassign') {
    if (!hasPermission(context.user.role, 'devices.manage')) return NextResponse.json({ error: 'Only an owner can reassign a cash session to another registered browser.' }, { status: 403 });
  } else if (parsed.data.action === 'entry') {
    if (!hasPermission(context.user.role, 'sales.create') || !hasPermission(context.user.role, 'cash.drawer.move')) return NextResponse.json({ error: 'You do not have permission to record drawer movements.' }, { status: 403 });
  } else if (!hasPermission(context.user.role, 'sales.create')) return NextResponse.json({ error: 'You do not have permission to manage a cash session.' }, { status: 403 });

  const deviceId = requestCashSessionDeviceId(request);
  if (parsed.data.action === 'open') {
    if (!deviceId) return NextResponse.json({ error: 'Refresh this browser and try again to register its cash session.' }, { status: 400 });
    try { await registerSyncDevice(context.database, { deviceId, userId: context.user.id, label: 'Cash register browser' }); }
    catch (error) {
      if (error instanceof Error && error.message === 'DEVICE_REVOKED') return NextResponse.json({ error: 'This browser was revoked by an owner. Ask an owner to restore its sync access.' }, { status: 403 });
      if (error instanceof Error && error.message === 'DEVICE_ID_IN_USE') return NextResponse.json({ error: 'This browser identifier belongs to another account.' }, { status: 409 });
      return NextResponse.json({ error: 'This browser could not be registered for the cash session.' }, { status: 503 });
    }
  } else if (parsed.data.action === 'entry' || parsed.data.action === 'close') {
    if (!deviceId || !await authorizeSyncDevice(context.database, context.user.id, deviceId)) return NextResponse.json({ error: 'This browser is not registered for cash-session access. Sync this browser and try again.' }, { status: 403 });
  }

  const transaction = context.database.client.startSession();
  try {
    let result: unknown;
    await transaction.withTransaction(async () => {
      const actor = { id: context.user.id, name: context.user.name, role: context.user.role, ...(deviceId ? { deviceId } : {}) };
      if (parsed.data.action === 'open') result = await openCashSession(context.database, transaction, actor, { ...parsed.data, deviceId: deviceId! });
      else if (parsed.data.action === 'entry') result = await recordCashEntry(context.database, transaction, actor, parsed.data);
      else if (parsed.data.action === 'close') result = await closeCashSession(context.database, transaction, actor, parsed.data);
      else if (parsed.data.action === 'reassign') result = await reassignCashSessionDevice(context.database, transaction, actor, parsed.data);
      else result = await approveCashSession(context.database, transaction, actor, parsed.data.sessionId);
    });
    return NextResponse.json({ result }, { headers: { 'Cache-Control': 'no-store' } });
  } catch (error) {
    const code = error instanceof Error ? error.message : '';
    if (code === 'CASH_COUNT_EXPECTED_CHANGED') return NextResponse.json({ code, error: 'Expected cash changed before closing. Check the refreshed expected amount and count the drawer again before submitting.' }, { status: 409 });
    const errors: Record<string, { message: string; status: number }> = {
      CASH_REGISTER_UNAVAILABLE: { message: 'Choose an active cash register.', status: 400 },
      CASH_REGISTER_ALREADY_OPEN: { message: 'This cashier or counter already has an open session.', status: 409 },
      CASHIER_SESSION_ALREADY_OPEN: { message: 'Close your existing cash session before opening another counter.', status: 409 },
      CASH_SESSION_ID_CONFLICT: { message: 'This session ID belongs to another cashier or register.', status: 409 },
      CASH_SESSION_UNAVAILABLE: { message: 'This session is closed or belongs to another cashier.', status: 409 },
      CASH_SESSION_DEVICE_MISMATCH: { message: 'This cash session is assigned to another browser. Use the browser that opened the session.', status: 409 },
      CASH_SESSION_DEVICE_REQUIRED: { message: 'Register this browser before using the cash session.', status: 403 },
      CASH_SESSION_DEVICE_ALREADY_ASSIGNED: { message: 'Choose a different registered browser for this session.', status: 409 },
      CASH_SESSION_TARGET_DEVICE_UNAVAILABLE: { message: 'Choose an active browser registered to this cashier.', status: 400 },
      CASH_SESSION_ASSIGNMENT_ID_CONFLICT: { message: 'This reassignment request ID has already been used for different details.', status: 409 },
      CASH_ENTRY_DRAWER_INSUFFICIENT: { message: 'The drawer does not have enough recorded cash for this movement. No cash or accounting entry was saved.', status: 409 },
      CASH_ENTRY_AMOUNT_INVALID: { message: 'Cash movement amount must be greater than zero.', status: 400 },
      CASH_ENTRY_ID_CONFLICT: { message: 'This cash movement ID has already been used.', status: 409 },
      CASH_SESSION_REVIEW_UNAVAILABLE: { message: 'This session no longer needs approval.', status: 409 }
    };
    if (errors[code]) return NextResponse.json({ error: errors[code].message }, { status: errors[code].status });
    return NextResponse.json({ error: 'Cash session could not be saved.' }, { status: 500 });
  } finally { await transaction.endSession(); }
}
