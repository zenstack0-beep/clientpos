import { NextResponse } from 'next/server';
import { z } from 'zod';
import { money } from '@/lib/financial/decimal';
import { getAuthenticatedUser } from '@/lib/auth/current-user';
import { hasPermission } from '@/lib/auth/permissions';
import { customerPaymentSchema } from '@/lib/validation/payment';
import { createCustomerPaymentInTransaction } from '@/modules/accounting/payments';
import { requestCashSessionDeviceId } from '@/lib/security/cash-session-device';
import { authorizeSyncDevice } from '@/modules/synchronization/devices';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(request: Request) {
  const headers = { 'Cache-Control': 'private, no-store' };
  const context = await getAuthenticatedUser();
  if (!context) return NextResponse.json({ error: 'Please sign in again.' }, { status: 401, headers });
  if (!hasPermission(context.user.role, 'customers.payment')) return NextResponse.json({ error: 'You do not have permission to receive customer payments.' }, { status: 403, headers });
  const input = z.uuid().safeParse(new URL(request.url).searchParams.get('customerId'));
  if (!input.success) return NextResponse.json({ error: 'Select a valid customer.' }, { status: 400, headers });
  try {
    const customerId = input.data;
    const [customer, balance] = await Promise.all([
      context.database.collection('customers').findOne({ id: customerId }, { projection: { _id: 0, id: 1 } }),
      context.database.collection('customer_balances').findOne({ customerId }, { projection: { _id: 0, balance: 1 } })
    ]);
    if (!customer) return NextResponse.json({ error: 'This customer is unavailable.' }, { status: 404, headers });
    return NextResponse.json({ customerId, outstandingAmount: money(balance?.balance?.toString() ?? '0').toFixed(2) }, { headers });
  } catch {
    return NextResponse.json({ error: 'Current customer balance is unavailable.' }, { status: 503, headers });
  }
}

export async function POST(request: Request) {
  const origin = request.headers.get('origin');
  if (origin) { try { if (new URL(origin).host !== new URL(request.url).host) return NextResponse.json({ error: 'Cross-origin request rejected.' }, { status: 403 }); } catch { return NextResponse.json({ error: 'Invalid request origin.' }, { status: 403 }); } }
  const context = await getAuthenticatedUser();
  if (!context) return NextResponse.json({ error: 'Please sign in again.' }, { status: 401 });
  if (!hasPermission(context.user.role, 'customers.payment')) return NextResponse.json({ error: 'You do not have permission to receive customer payments.' }, { status: 403 });
  const raw = await request.text();
  if (Buffer.byteLength(raw) > 16_384) return NextResponse.json({ error: 'Payment request is too large.' }, { status: 413 });
  let body: unknown = null;
  try { body = JSON.parse(raw); } catch { /* schema response below */ }
  const parsed = customerPaymentSchema.safeParse(body);
  if (!parsed.success) return NextResponse.json({ error: 'Check the payment details and try again.' }, { status: 400 });
  const deviceId = parsed.data.method === 'cash' ? requestCashSessionDeviceId(request) : null;
  if (parsed.data.method === 'cash' && (!deviceId || !await authorizeSyncDevice(context.database, context.user.id, deviceId))) return NextResponse.json({ error: 'This browser is not registered for cash-session access. Sync this browser and try again.' }, { status: 403 });
  const session = context.database.client.startSession();
  try {
    let result: Awaited<ReturnType<typeof createCustomerPaymentInTransaction>> | undefined;
    await session.withTransaction(async () => { result = await createCustomerPaymentInTransaction(context.database, session, { id: context.user.id, role: context.user.role, ...(deviceId ? { deviceId } : {}) }, parsed.data); });
    return NextResponse.json({ payment: result }, { status: result?.duplicate ? 200 : 201, headers: { 'Cache-Control': 'no-store' } });
  } catch (error) {
    const code = error instanceof Error ? error.message : '';
    if (code === 'PAYMENT_ID_CONFLICT') return NextResponse.json({ error: 'This payment ID belongs to another payment.' }, { status: 409 });
    if (code === 'DIVISION_UNAVAILABLE') return NextResponse.json({ error: 'This division is unavailable.' }, { status: 400 });
    if (code === 'CUSTOMER_UNAVAILABLE') return NextResponse.json({ error: 'This customer is unavailable.' }, { status: 400 });
    if (code === 'ARCHIVED_CUSTOMER_PAYMENT_EXCEEDS_DUE') return NextResponse.json({ error: 'Archived customers can only pay their outstanding invoices in the selected division. Restore this customer to record an advance.' }, { status: 409 });
    if (code === 'CUSTOMER_LEDGER_RECONCILIATION_REQUIRED') return NextResponse.json({ error: 'Customer invoices and balance need reconciliation before this payment can be posted.' }, { status: 409 });
    if (code === 'CASH_SESSION_REQUIRED') return NextResponse.json({ error: 'Open your division cash register before receiving cash.' }, { status: 400 });
    if (code === 'CASH_SESSION_UNAVAILABLE') return NextResponse.json({ error: 'The cash session is closed, belongs to another cashier, or is for another division.' }, { status: 409 });
    if (code === 'CASH_SESSION_DEVICE_MISMATCH') return NextResponse.json({ error: 'This cash session is assigned to another browser. Use the browser that opened the session.' }, { status: 409 });
    if (code === 'CASH_SESSION_METHOD_MISMATCH') return NextResponse.json({ error: 'A cash session can only be attached to a cash payment.' }, { status: 400 });
    return NextResponse.json({ error: 'Customer payment could not be posted. No receipt or journal was saved.' }, { status: 500 });
  } finally { await session.endSession(); }
}
