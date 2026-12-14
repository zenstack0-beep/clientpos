import { NextResponse } from 'next/server';
import Decimal from 'decimal.js';
import { z } from 'zod';
import { getAuthenticatedUser } from '@/lib/auth/current-user';
import { hasPermission } from '@/lib/auth/permissions';
import { saleSchema } from '@/lib/validation/sale';
import { requestCashSessionDeviceId } from '@/lib/security/cash-session-device';
import { authorizeSyncDevice } from '@/modules/synchronization/devices';
import { createSaleInTransaction } from '@/modules/shop/sales';
import { canReverseShopSale, reverseShopSaleInTransaction, saleReversalFailure } from '@/modules/shop/sale-reversal';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
const headers = { 'Cache-Control': 'private, no-store' };
const bodySchema = z.object({
  reversalId: z.uuid(), reason: z.string().trim().min(3).max(240),
  expectedTotal: z.string().regex(/^\d{1,12}\.\d{2}$/), sale: saleSchema
}).strict();

const errors: Record<string, string> = {
  ADJUSTMENT_CONFLICT: 'This replacement bill already belongs to another operation.',
  ADJUSTMENT_TOTAL_CHANGED: 'The server total changed. Reopen Adjust bill to refresh prices, discounts and stock before saving.',
  INSUFFICIENT_STOCK: 'Not enough stock for the replacement. The original invoice was not changed.',
  CUSTOMER_REQUIRED_FOR_CREDIT: 'Select a customer or settle the full balance.',
  CUSTOMER_CREDIT_LIMIT: 'The replacement exceeds the customer credit limit.',
  CUSTOMER_UNAVAILABLE: 'The selected customer is no longer available.',
  WHOLESALE_PRICE_UNAVAILABLE: 'A product does not have a wholesale price.',
  PRODUCT_UNAVAILABLE: 'One of the replacement products is no longer active.',
  CASH_SESSION_REQUIRED: 'Open the Shop cash drawer before recording cash.',
  CASH_SESSION_UNAVAILABLE: 'An authorized Shop cash drawer must be open on this browser.',
  CASH_SESSION_DEVICE_MISMATCH: 'Use the registered browser for the selected cash drawer.'
};

export async function POST(request: Request, { params }: { params: Promise<{ saleId: string }> }) {
  const origin = request.headers.get('origin');
  if (origin && origin !== new URL(request.url).origin) return NextResponse.json({ error: 'Cross-origin request rejected.' }, { status: 403, headers });
  const context = await getAuthenticatedUser();
  if (!context) return NextResponse.json({ error: 'Please sign in again.' }, { status: 401, headers });
  if (!canReverseShopSale(context.user.role) || !hasPermission(context.user.role, 'sales.create')) return NextResponse.json({ error: 'Only authorized managers can adjust a posted invoice.' }, { status: 403, headers });

  const originalId = z.uuid().safeParse((await params).saleId);
  const raw = await request.text();
  if (Buffer.byteLength(raw) > 128000) return NextResponse.json({ error: 'Adjustment is too large.' }, { status: 413, headers });
  let body: unknown;
  try { body = JSON.parse(raw); } catch { /* handled by schema */ }
  const parsed = bodySchema.safeParse(body);
  if (!originalId.success || !parsed.success) return NextResponse.json({ error: 'Check the adjustment details and reason.' }, { status: 400, headers });
  const { sale, reversalId, reason, expectedTotal } = parsed.data;
  if (sale.saleId === originalId.data || reversalId === originalId.data || reversalId === sale.saleId || sale.divisionId !== 'aquarium-shop' || sale.locationId !== 'aquarium-shop' || sale.originMode !== 'online' || sale.occurredAt) {
    return NextResponse.json({ error: 'Only an online Shop bill can replace this invoice.' }, { status: 400, headers });
  }
  const deviceId = requestCashSessionDeviceId(request);
  if (sale.cashSessionId && (!deviceId || !await authorizeSyncDevice(context.database, context.user.id, deviceId))) {
    return NextResponse.json({ error: 'Register this browser for Shop cash-session access first.' }, { status: 403, headers });
  }
  const actor = { id: context.user.id, role: context.user.role, ...(deviceId ? { deviceId } : {}) };
  const database = context.database;
  const transaction = database.client.startSession();
  try {
    const result = await transaction.withTransaction(async () => {
      const sales = database.collection('sales');
      const existing = await sales.findOne({ id: sale.saleId }, { session: transaction, projection: { replacesSaleId: 1 } });
      if (existing && existing.replacesSaleId !== originalId.data) throw new Error('ADJUSTMENT_CONFLICT');
      const old = await sales.findOne({ id: originalId.data }, { session: transaction, projection: { 'payments.method': 1 } });
      const oldCash = Array.isArray(old?.payments) && old.payments.some(row => row.method === 'cash');
      await reverseShopSaleInTransaction(database, transaction, actor, {
        reversalId, saleId: originalId.data, reason, kind: 'adjust', replacementSaleId: sale.saleId,
        ...(oldCash && sale.cashSessionId ? { cashSessionId: sale.cashSessionId } : {})
      });
      const replacement = await createSaleInTransaction(database, transaction, actor, sale);
      if (!new Decimal(replacement.totalAmount).eq(expectedTotal)) throw new Error('ADJUSTMENT_TOTAL_CHANGED');
      if (!replacement.duplicate) await sales.updateOne({ id: sale.saleId }, { $set: { replacesSaleId: originalId.data, saleReversalId: reversalId } }, { session: transaction });
      return replacement;
    });
    return NextResponse.json({ sale: result }, { status: result.duplicate ? 200 : 201, headers });
  } catch (error) {
    const code = error instanceof Error ? error.message : '';
    if (errors[code]) return NextResponse.json({ error: errors[code] }, { status: 409, headers });
    const [message, status] = saleReversalFailure(error);
    return NextResponse.json({ error: message }, { status, headers });
  } finally { await transaction.endSession(); }
}
