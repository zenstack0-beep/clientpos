import { NextResponse } from 'next/server';
import { getAuthenticatedUser } from '@/lib/auth/current-user';
import { hasPermission } from '@/lib/auth/permissions';
import { purchaseSchema } from '@/lib/validation/purchase';
import { receivePurchaseInTransaction } from '@/modules/purchasing/receive';
import { requestCashSessionDeviceId } from '@/lib/security/cash-session-device';
import { authorizeSyncDevice } from '@/modules/synchronization/devices';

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
  if (!hasPermission(context.user.role, 'purchases.manage')) return NextResponse.json({ error: 'You do not have permission to view purchases.' }, { status: 403 });
  const rows = await context.database.collection('purchases').find({}, { projection: { _id: 0, id: 1, purchaseNumber: 1, supplierInvoiceNumber: 1, supplierName: 1, divisionId: 1, locationId: 1, totalAmount: 1, paidAmount: 1, dueAmount: 1, occurredAt: 1, createdAt: 1 }, sort: { createdAt: -1 }, limit: 100 }).toArray();
  return NextResponse.json({ purchases: rows.map(row => ({ ...row, totalAmount: String(row.totalAmount), paidAmount: String(row.paidAmount), dueAmount: String(row.dueAmount) })) }, { headers: { 'Cache-Control': 'no-store' } });
}

export async function POST(request: Request) {
  if (!originAllowed(request)) return NextResponse.json({ error: 'Cross-origin request rejected.' }, { status: 403 });
  const context = await getAuthenticatedUser();
  if (!context) return NextResponse.json({ error: 'Please sign in again.' }, { status: 401 });
  if (!hasPermission(context.user.role, 'purchases.manage')) return NextResponse.json({ error: 'You do not have permission to record purchases.' }, { status: 403 });
  const raw = await request.text();
  if (Buffer.byteLength(raw) > 128_000) return NextResponse.json({ error: 'Purchase request is too large.' }, { status: 413 });
  let body: unknown = null;
  try { body = JSON.parse(raw); } catch { /* schema response below */ }
  const parsed = purchaseSchema.safeParse(body);
  if (!parsed.success) return NextResponse.json({ error: 'Check the supplier invoice and item details.' }, { status: 400 });
  const hasCash = parsed.data.payments.some(payment => payment.method === 'cash');
  const deviceId = hasCash ? requestCashSessionDeviceId(request) : null;
  if (hasCash && (!deviceId || !await authorizeSyncDevice(context.database, context.user.id, deviceId))) return NextResponse.json({ error: 'This browser is not registered for cash-session access. Sync this browser and try again.' }, { status: 403 });
  const session = context.database.client.startSession();
  try {
    let result: Awaited<ReturnType<typeof receivePurchaseInTransaction>> | undefined;
    await session.withTransaction(async () => {
      result = await receivePurchaseInTransaction(context.database, session, { id: context.user.id, role: context.user.role, ...(deviceId ? { deviceId } : {}) }, parsed.data);
    });
    if (!result) return NextResponse.json({ error: 'Purchase could not be saved.' }, { status: 500 });
    return NextResponse.json({ purchase: result }, { status: result.duplicate ? 200 : 201, headers: { 'Cache-Control': 'no-store' } });
  } catch (error) {
    const code = error instanceof Error ? error.message : '';
    if (code === 'PURCHASE_ID_CONFLICT' || (error as { code?: number }).code === 11000) return NextResponse.json({ error: 'This purchase ID or supplier invoice already exists.' }, { status: 409 });
    if (code === 'TRANSFER_NOT_AUTHORIZED') return NextResponse.json({ error: 'You do not have permission to distribute incoming stock.' }, { status: 403 });
    if (code === 'CASH_SESSION_UNAVAILABLE') return NextResponse.json({ error: 'The cash session is closed, belongs to another cashier, or is for another division.' }, { status: 409 });
    if (code === 'CASH_SESSION_DEVICE_MISMATCH') return NextResponse.json({ error: 'This cash session is assigned to another browser. Use the browser that opened the session.' }, { status: 409 });
    const messages: Record<string, string> = {
      DIVISION_UNAVAILABLE: 'This business division is unavailable.', LOCATION_UNAVAILABLE: 'This location is unavailable for the selected division.',
      SUPPLIER_UNAVAILABLE: 'This supplier is unavailable.', CATALOG_CONFIGURATION_UNAVAILABLE: 'Catalogue settings are incomplete.',
      PRODUCT_UNAVAILABLE: 'A product is unavailable, inactive, or not stock tracked.', PRODUCT_UNIT_UNAVAILABLE: 'A product unit is not configured.',
      INVALID_PURCHASE_ALLOCATION: 'Allocation must use valid quantities and cannot exceed the received quantity.',
      INSUFFICIENT_STOCK: 'There is not enough unreserved stock to complete this allocation.',
      INVALID_PURCHASE_LINE: 'A purchase quantity or cost is invalid.', INVALID_PURCHASE_DISCOUNT: 'The purchase discount exceeds goods value.',
      PURCHASE_TOTAL_INVALID: 'The purchase total must be greater than zero.', PAYMENT_EXCEEDS_TOTAL: 'Payments exceed the purchase total.',
      SUPPLIER_ADVANCE_INSUFFICIENT: 'The supplier advance is not sufficient for this payment.',
      CASH_SESSION_REQUIRED: 'Open your cash register session before paying cash for this purchase.'
    };
    if (messages[code]) return NextResponse.json({ error: messages[code] }, { status: 400 });
    return NextResponse.json({ error: 'Purchase could not be completed. No stock or accounting records were posted.' }, { status: 500 });
  } finally { await session.endSession(); }
}
