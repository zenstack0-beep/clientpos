import { NextResponse } from 'next/server';
import { getAuthenticatedUser } from '@/lib/auth/current-user';
import { hasPermission } from '@/lib/auth/permissions';
import { saleSchema } from '@/lib/validation/sale';
import { createSaleInTransaction } from '@/modules/shop/sales';
import { requestCashSessionDeviceId } from '@/lib/security/cash-session-device';
import { authorizeSyncDevice } from '@/modules/synchronization/devices';
import { decimal } from '@/lib/financial/decimal';
import Decimal from 'decimal.js';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

function originAllowed(request: Request): boolean {
  const origin = request.headers.get('origin');
  if (!origin) return true;
  try { return new URL(origin).host === new URL(request.url).host; }
  catch { return false; }
}

export async function GET(request: Request) {
  const context = await getAuthenticatedUser();
  if (!context) return NextResponse.json({ error: 'Please sign in again.' }, { status: 401 });
  const canReadAll = hasPermission(context.user.role, 'sales.read.all');
  if (!canReadAll && !hasPermission(context.user.role, 'sales.read.own')) return NextResponse.json({ error: 'You do not have permission to view sales.' }, { status: 403 });
  const filter: Record<string, unknown> = {};
  if (!canReadAll) filter.createdByUserId = context.user.id;
  const divisionId = new URL(request.url).searchParams.get('divisionId');
  if (divisionId) filter.divisionId = divisionId;
  const rows = await context.database.collection('sales').find(filter, {
    projection: { _id: 0, id: 1, invoiceNumber: 1, divisionId: 1, locationId: 1, customerName: 1, totalAmount: 1, paidAmount: 1, dueAmount: 1, createdByUserId: 1, occurredAt: 1, createdAt: 1 },
    sort: { createdAt: -1 }, limit: 100
  }).toArray();
  const allocations = rows.length ? await context.database.collection<{ saleId: string; amount: { toString(): string } }>('payment_allocations').find({ saleId: { $in: rows.map(row => String(row.id)) } }, { projection: { _id: 0, saleId: 1, amount: 1 } }).toArray() : [];
  const allocatedBySale = new Map<string, string>();
  for (const allocation of allocations) allocatedBySale.set(allocation.saleId, decimal(allocatedBySale.get(allocation.saleId) || '0').plus(allocation.amount.toString()).toFixed(2));
  return NextResponse.json({ sales: rows.map(row => ({ ...row, totalAmount: String(row.totalAmount), paidAmount: String(row.paidAmount), dueAmount: Decimal.max(0, decimal(String(row.dueAmount)).minus(allocatedBySale.get(String(row.id)) || '0')).toFixed(2) })) }, { headers: { 'Cache-Control': 'no-store' } });
}

export async function POST(request: Request) {
  if (!originAllowed(request)) return NextResponse.json({ error: 'Cross-origin request rejected.' }, { status: 403 });
  const context = await getAuthenticatedUser();
  if (!context) return NextResponse.json({ error: 'Please sign in again.' }, { status: 401 });
  if (!hasPermission(context.user.role, 'sales.create')) return NextResponse.json({ error: 'You do not have permission to create sales.' }, { status: 403 });
  const raw = await request.text();
  if (Buffer.byteLength(raw) > 128_000) return NextResponse.json({ error: 'Sale request is too large.' }, { status: 413 });
  let body: unknown = null;
  try { body = JSON.parse(raw); } catch { /* schema response below */ }
  const parsed = saleSchema.safeParse(body);
  if (!parsed.success) return NextResponse.json({ error: 'Check the invoice details and try again.' }, { status: 400 });
  const hasCash = parsed.data.payments.some(payment => payment.method === 'cash');
  const deviceId = hasCash ? requestCashSessionDeviceId(request) : null;
  if (hasCash && (!deviceId || !await authorizeSyncDevice(context.database, context.user.id, deviceId))) return NextResponse.json({ error: 'This browser is not registered for cash-session access. Sync this browser and try again.' }, { status: 403 });

  const session = context.database.client.startSession();
  try {
    let result: Awaited<ReturnType<typeof createSaleInTransaction>> | undefined;
    await session.withTransaction(async () => {
      result = await createSaleInTransaction(context.database, session, { id: context.user.id, role: context.user.role, ...(deviceId ? { deviceId } : {}) }, parsed.data);
    });
    if (!result) return NextResponse.json({ error: 'Sale could not be saved.' }, { status: 500 });
    return NextResponse.json({ sale: result }, { status: result.duplicate ? 200 : 201, headers: { 'Cache-Control': 'no-store' } });
  } catch (error) {
    const code = error instanceof Error ? error.message : '';
    if (code === 'SALE_ID_CONFLICT') return NextResponse.json({ error: 'This invoice ID already belongs to a different sale.' }, { status: 409 });
    const clientErrors: Record<string, string> = {
      DIVISION_UNAVAILABLE: 'This business division is unavailable.', LOCATION_UNAVAILABLE: 'This location is unavailable for the selected division.',
      CUSTOMER_UNAVAILABLE: 'This customer is unavailable.', CATALOG_CONFIGURATION_UNAVAILABLE: 'Catalogue settings are incomplete.',
      WHOLESALE_PRICE_UNAVAILABLE: 'A product has no wholesale price. Remove it or ask a manager to set its wholesale price.',
      PRODUCT_PRICE_UNAVAILABLE: 'A product has no valid retail price.',
      PRODUCT_UNAVAILABLE: 'A product is unavailable or inactive.', PRODUCT_UNIT_UNAVAILABLE: 'A product unit is not configured.',
      INVALID_QUANTITY: 'A product quantity is invalid.', INVALID_DISCOUNT: 'A discount is invalid for this invoice.',
      DISCOUNT_NOT_AUTHORIZED: 'Your role cannot apply discounts.', BELOW_COST_NOT_AUTHORIZED: 'Your role cannot approve a below-cost sale.',
      DISCOUNT_EXCEEDS_MARGIN: 'Discount is higher than the available profit. Lower the discount and try again.',
      DISCOUNT_LIMIT_EXCEEDED: 'This sale exceeds the maximum discount set for the workspace.', BELOW_COST_BLOCKED: 'Workspace settings strictly block sales below acquisition cost.',
      INSUFFICIENT_STOCK: 'Available stock is not sufficient for this sale.', PAYMENT_EXCEEDS_TOTAL: 'Payment amounts exceed the invoice total.',
      CUSTOMER_REQUIRED_FOR_CREDIT: 'Select a customer before leaving an invoice balance.', CREDIT_NOT_AUTHORIZED: 'Your role cannot create a credit sale.',
      CUSTOMER_CREDIT_LIMIT: 'This sale exceeds the customer credit limit.', CUSTOMER_REQUIRED_FOR_ADVANCE: 'Select a customer to use an advance payment.',
      CUSTOMER_ADVANCE_INSUFFICIENT: 'The customer advance is not sufficient for this payment.', SALE_TOTAL_INVALID: 'Invoice total must be greater than zero.',
      CASH_SESSION_REQUIRED: 'Open your cash register session before taking cash for this sale.', CASH_SESSION_UNAVAILABLE: 'Your cash register session is closed or belongs to another cashier.'
    };
    if (code === 'CASH_SESSION_DEVICE_MISMATCH') return NextResponse.json({ error: 'This cash session is assigned to another browser. Use the browser that opened the session.' }, { status: 409 });
    if (clientErrors[code]) return NextResponse.json({ error: clientErrors[code] }, { status: 400 });
    return NextResponse.json({ error: 'Sale could not be completed. No stock or accounting records were posted.' }, { status: 500 });
  } finally { await session.endSession(); }
}
