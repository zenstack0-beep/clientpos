import { NextResponse } from 'next/server';
import { getAuthenticatedUser } from '@/lib/auth/current-user';
import { requestCashSessionDeviceId } from '@/lib/security/cash-session-device';
import { saleReversalSchema } from '@/lib/validation/sale-reversal';
import { canReverseShopSale, reverseShopSaleInTransaction, saleReversalFailure } from '@/modules/shop/sale-reversal';
import { authorizeSyncDevice } from '@/modules/synchronization/devices';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST(request: Request, { params }: { params: Promise<{ saleId: string }> }) {
  const origin = request.headers.get('origin');
  if (origin) {
    try { if (new URL(origin).origin !== new URL(request.url).origin) return NextResponse.json({ error: 'Cross-origin request rejected.' }, { status: 403 }); }
    catch { return NextResponse.json({ error: 'Invalid request origin.' }, { status: 403 }); }
  }
  const context = await getAuthenticatedUser();
  if (!context) return NextResponse.json({ error: 'Please sign in again.' }, { status: 401 });
  if (!canReverseShopSale(context.user.role)) return NextResponse.json({ error: 'Only shop owners and managers can void an invoice.' }, { status: 403 });
  const { saleId } = await params;
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(saleId)) return NextResponse.json({ error: 'Sale reference is invalid.' }, { status: 400 });
  const raw = await request.text();
  if (Buffer.byteLength(raw) > 4_096) return NextResponse.json({ error: 'Reversal request is too large.' }, { status: 413 });
  let body: unknown = null;
  try { body = JSON.parse(raw); } catch { /* validation response below */ }
  const parsed = saleReversalSchema.safeParse(body);
  if (!parsed.success) return NextResponse.json({ error: 'Enter a reason for reversing this invoice.' }, { status: 400 });
  const deviceId = parsed.data.cashSessionId ? requestCashSessionDeviceId(request) : null;
  if (parsed.data.cashSessionId && (!deviceId || !await authorizeSyncDevice(context.database, context.user.id, deviceId))) {
    return NextResponse.json({ error: 'This browser is not registered for access to the cash session.' }, { status: 403 });
  }
  const session = context.database.client.startSession();
  try {
    const reversal = await session.withTransaction(() => reverseShopSaleInTransaction(context.database, session, {
      id: context.user.id, role: context.user.role, ...(deviceId ? { deviceId } : {})
    }, { ...parsed.data, saleId, kind: 'void' }));
    return NextResponse.json({ reversal }, { status: reversal.duplicate ? 200 : 201, headers: { 'Cache-Control': 'no-store' } });
  } catch (cause) {
    const [error, status] = saleReversalFailure(cause);
    return NextResponse.json({ error }, { status });
  } finally { await session.endSession(); }
}
