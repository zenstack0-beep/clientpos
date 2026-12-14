import { NextResponse } from 'next/server';
import { getAuthenticatedUser } from '@/lib/auth/current-user';
import { hasPermission } from '@/lib/auth/permissions';
import { saleReturnSchema } from '@/lib/validation/sale-return';
import { createSaleReturnInTransaction } from '@/modules/shop/returns';
import { requestCashSessionDeviceId } from '@/lib/security/cash-session-device';
import { authorizeSyncDevice } from '@/modules/synchronization/devices';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

function originAllowed(request: Request) {
  const origin = request.headers.get('origin');
  if (!origin) return true;
  try { return new URL(origin).host === new URL(request.url).host; } catch { return false; }
}

export async function POST(request: Request, { params }: { params: Promise<{ saleId: string }> }) {
  if (!originAllowed(request)) return NextResponse.json({ error: 'Cross-origin request rejected.' }, { status: 403 });
  const context = await getAuthenticatedUser();
  if (!context) return NextResponse.json({ error: 'Please sign in again.' }, { status: 401 });
  if (!hasPermission(context.user.role, 'sales.refund')) return NextResponse.json({ error: 'You do not have permission to process returns.' }, { status: 403 });
  const { saleId } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(saleId)) return NextResponse.json({ error: 'Sale reference is invalid.' }, { status: 400 });
  const raw = await request.text();
  if (Buffer.byteLength(raw) > 32_768) return NextResponse.json({ error: 'Return request is too large.' }, { status: 413 });
  let body: unknown = null;
  try { body = JSON.parse(raw); } catch { /* validation response below */ }
  const parsed = saleReturnSchema.safeParse(body);
  if (!parsed.success || parsed.data.saleId !== saleId) return NextResponse.json({ error: 'Check the return details and try again.' }, { status: 400 });
  const deviceId = parsed.data.refundMethod === 'cash' ? requestCashSessionDeviceId(request) : null;
  if (parsed.data.refundMethod === 'cash' && (!deviceId || !await authorizeSyncDevice(context.database, context.user.id, deviceId))) return NextResponse.json({ error: 'This browser is not registered for cash-session access. Sync this browser and try again.' }, { status: 403 });
  const transaction = context.database.client.startSession();
  try {
    let result: Awaited<ReturnType<typeof createSaleReturnInTransaction>> | undefined;
    await transaction.withTransaction(async () => {
      result = await createSaleReturnInTransaction(context.database, transaction, { id: context.user.id, role: context.user.role, ...(deviceId ? { deviceId } : {}) }, parsed.data);
    });
    if (!result) return NextResponse.json({ error: 'Return could not be recorded.' }, { status: 500 });
    return NextResponse.json({ saleReturn: result }, { status: result.duplicate ? 200 : 201, headers: { 'Cache-Control': 'no-store' } });
  } catch (cause) {
    const code = (cause as Error).message;
    if (code === 'RETURN_ID_CONFLICT' || (cause as { code?: number }).code === 11000) return NextResponse.json({ error: 'This return ID conflicts with an existing return.' }, { status: 409 });
    const errors: Record<string, [string, number]> = {
      RETURN_NOT_AUTHORIZED: ['You are not authorized to process returns.', 403],
      'Journal references a missing or inactive account.': ['Return could not be recorded. No return was posted.', 409],
      CASH_SESSION_REQUIRED: ['Open your division cash register before refunding cash.', 400],
      CASH_SESSION_UNAVAILABLE: ['The cash drawer is closed, belongs to another cashier, or is not at this sale location.', 409],
      CASH_SESSION_DEVICE_MISMATCH: ['This cash session is assigned to another browser. Use the browser that opened the session.', 409],
      CASH_REFUND_DRAWER_INSUFFICIENT: ['This drawer does not have enough recorded cash for the refund. No return was posted.', 409],
      CASH_REFUND_REQUIRES_ONLINE: ['Cash refunds must be posted while connected so the refund and drawer update together.', 409],
      RETURN_SALE_REVERSED: ['This invoice was voided or adjusted and cannot be returned.', 409],
      RETURN_SALE_UNAVAILABLE: ['The original sale is unavailable.', 404],
      RETURN_LINE_UNAVAILABLE: ['A return line does not exist on the original invoice.', 400],
      RETURN_QUANTITY_EXCEEDS_SOLD: ['The return quantity exceeds the quantity remaining on this invoice line.', 409],
      RETURN_EXCEEDS_REFUNDABLE_TENDER: ['The refund exceeds the remaining amount paid by the selected method.', 409],
      RETURN_CUSTOMER_REQUIRED: ['A customer account is required to issue customer credit.', 400],
      RETURN_AMOUNT_RECONCILIATION_REQUIRED: ['The original line amount requires review before this return.', 409],
      RETURN_COST_RECONCILIATION_REQUIRED: ['The original cost snapshot requires review before this return.', 409],
      RETURN_STOCK_SNAPSHOT_MISSING: ['This older invoice does not contain a stock-tracking snapshot. Review it manually.', 409],
      CUSTOMER_LEDGER_RECONCILIATION_REQUIRED: ['The customer balance must be reconciled before issuing this credit.', 409],
      PRODUCT_UNIT_UNAVAILABLE: ['The product unit is no longer configured.', 409],
      RETURN_AMOUNT_INVALID: ['The return amount must be greater than zero.', 400]
    };
    const [message, status] = errors[code] || ['Return could not be recorded. No return was posted.', 500];
    return NextResponse.json({ error: message }, { status });
  } finally { await transaction.endSession(); }
}
