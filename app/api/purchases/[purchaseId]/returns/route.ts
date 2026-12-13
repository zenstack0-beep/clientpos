import { NextResponse } from 'next/server';
import { getAuthenticatedUser } from '@/lib/auth/current-user';
import { hasPermission } from '@/lib/auth/permissions';
import { purchaseReturnSchema } from '@/lib/validation/purchase-return';
import { createPurchaseReturnInTransaction } from '@/modules/purchasing/returns';
import { requestCashSessionDeviceId } from '@/lib/security/cash-session-device';
import { authorizeSyncDevice } from '@/modules/synchronization/devices';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

function originAllowed(request: Request) {
  const origin = request.headers.get('origin');
  if (!origin) return true;
  try { return new URL(origin).host === new URL(request.url).host; } catch { return false; }
}

export async function POST(request: Request, { params }: { params: Promise<{ purchaseId: string }> }) {
  if (!originAllowed(request)) return NextResponse.json({ error: 'Cross-origin request rejected.' }, { status: 403 });
  const context = await getAuthenticatedUser();
  if (!context) return NextResponse.json({ error: 'Please sign in again.' }, { status: 401 });
  if (!hasPermission(context.user.role, 'purchases.manage')) return NextResponse.json({ error: 'You do not have permission to return purchases.' }, { status: 403 });
  const { purchaseId } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(purchaseId)) return NextResponse.json({ error: 'Purchase reference is invalid.' }, { status: 400 });
  const raw = await request.text();
  if (Buffer.byteLength(raw) > 32_768) return NextResponse.json({ error: 'Return request is too large.' }, { status: 413 });
  let body: unknown = null;
  try { body = JSON.parse(raw); } catch { /* validation response below */ }
  const parsed = purchaseReturnSchema.safeParse(body);
  if (!parsed.success || parsed.data.purchaseId !== purchaseId) return NextResponse.json({ error: 'Check the return details and try again.' }, { status: 400 });
  const deviceId = parsed.data.refundMethod === 'cash' ? requestCashSessionDeviceId(request) : null;
  if (parsed.data.refundMethod === 'cash' && (!deviceId || !await authorizeSyncDevice(context.database, context.user.id, deviceId))) return NextResponse.json({ error: 'This browser is not registered for cash-session access. Sync this browser and try again.' }, { status: 403 });
  const transaction = context.database.client.startSession();
  try {
    let result: Awaited<ReturnType<typeof createPurchaseReturnInTransaction>> | undefined;
    await transaction.withTransaction(async () => {
      result = await createPurchaseReturnInTransaction(context.database, transaction, { id: context.user.id, role: context.user.role, ...(deviceId ? { deviceId } : {}) }, parsed.data);
    });
    if (!result) return NextResponse.json({ error: 'Return could not be recorded.' }, { status: 500 });
    return NextResponse.json({ purchaseReturn: result }, { status: result.duplicate ? 200 : 201, headers: { 'Cache-Control': 'no-store' } });
  } catch (cause) {
    const code = (cause as Error).message;
    if (code === 'PURCHASE_RETURN_ID_CONFLICT' || (cause as { code?: number }).code === 11000) return NextResponse.json({ error: 'This return ID conflicts with an existing return.' }, { status: 409 });
    const errors: Record<string, [string, number]> = {
      PURCHASE_VOID_STOCK_USED: ['Cannot void: an item was sold, used, or moved after receipt. Restocking does not make the receipt eligible for void.', 409],
      PURCHASE_VOID_HISTORY_UNAVAILABLE: ['Cannot verify the stock history for this purchase. Use the supplier return workflow instead.', 409],
      PURCHASE_VOID_NOT_AUTHORIZED: ['Only the owner can void a purchase.', 403],
      PURCHASE_ALREADY_VOID: ['This purchase was already voided.', 409],
      PURCHASE_VOID_PRIOR_RETURN: ['This purchase already has a return. Use supplier returns to handle the remaining items.', 409],
      PURCHASE_VOID_INVALID: ['A void must reverse all original lines together as supplier credit.', 400],
      PURCHASE_RETURN_NOT_AUTHORIZED: ['You are not authorized to return purchases.', 403],
      PURCHASE_RETURN_SOURCE_UNAVAILABLE: ['The original purchase is unavailable.', 404],
      PURCHASE_RETURN_LINE_UNAVAILABLE: ['A return line does not exist on the original purchase.', 400],
      PURCHASE_RETURN_QUANTITY_EXCEEDS_RECEIVED: ['The return quantity exceeds the quantity remaining on this purchase line.', 409],
      PURCHASE_RETURN_EXCEEDS_REFUNDABLE_TENDER: ['The cash or bank refund exceeds the original amount paid by that method.', 409],
      PURCHASE_RETURN_STOCK_UNAVAILABLE: [parsed.data.voidPurchase ? 'Not enough stock at one of the original receipt locations. If the items were moved, transfer them back before voiding.' : 'Not enough stock at the original receiving location. If the items were moved, transfer them back before recording this supplier return.', 409],
      PURCHASE_RETURN_STOCK_RECONCILIATION_REQUIRED: ['Inventory value needs reconciliation before this return.', 409],
      PURCHASE_RETURN_STOCK_VALUE_RECONCILIATION_REQUIRED: ['Inventory value needs reconciliation before this return.', 409],
      PURCHASE_RETURN_COST_RECONCILIATION_REQUIRED: ['The original purchase cost snapshot needs review before this return.', 409],
      SUPPLIER_LEDGER_RECONCILIATION_REQUIRED: ['The supplier balance needs reconciliation before applying this credit.', 409],
      PRODUCT_UNIT_UNAVAILABLE: ['The product unit is no longer configured.', 409],
      CATALOG_CONFIGURATION_UNAVAILABLE: ['Catalogue settings are incomplete.', 409],
      PURCHASE_RETURN_AMOUNT_INVALID: ['The return amount must be greater than zero.', 400],
      CASH_SESSION_REQUIRED: ['Open your cash register session before receiving a cash purchase refund.', 400],
      CASH_SESSION_UNAVAILABLE: ['The cash session is closed, belongs to another cashier, or is for another division.', 409],
      CASH_SESSION_DEVICE_MISMATCH: ['This cash session is assigned to another browser. Use the browser that opened the session.', 409],
      CASH_REFUND_REQUIRES_ONLINE: ['Cash purchase refunds must be recorded while connected to the internet.', 400]
    };
    const [message, status] = errors[code] || ['Return could not be recorded. No return was posted.', 500];
    return NextResponse.json({ error: message }, { status });
  } finally { await transaction.endSession(); }
}
