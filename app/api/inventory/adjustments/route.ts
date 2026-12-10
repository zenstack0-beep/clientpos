import { NextResponse } from 'next/server';
import { getAuthenticatedUser } from '@/lib/auth/current-user';
import { hasPermission } from '@/lib/auth/permissions';
import { adjustmentSchema } from '@/lib/validation/adjustment';
import { adjustStockInTransaction } from '@/modules/inventory/adjustment';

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
  if (!hasPermission(context.user.role, 'inventory.adjust')) return NextResponse.json({ error: 'You do not have permission to view inventory adjustments.' }, { status: 403 });
  const adjustments = await context.database.collection('inventory_adjustments').find({}, {
    projection: { _id: 0, id: 1, adjustmentNumber: 1, divisionId: 1, locationId: 1, locationName: 1, productId: 1, productName: 1, sku: 1, unitId: 1, quantityDelta: 1, unitCost: 1, totalCost: 1, reason: 1, notes: 1, status: 1, originMode: 1, occurredAt: 1, createdAt: 1 },
    sort: { occurredAt: -1, createdAt: -1 }, limit: 100
  }).toArray();
  return NextResponse.json({ adjustments: adjustments.map(row => ({ ...row, quantityDelta: String(row.quantityDelta), unitCost: String(row.unitCost), totalCost: String(row.totalCost) })) }, { headers: { 'Cache-Control': 'no-store' } });
}

export async function POST(request: Request) {
  if (!originAllowed(request)) return NextResponse.json({ error: 'Cross-origin request rejected.' }, { status: 403 });
  const context = await getAuthenticatedUser();
  if (!context) return NextResponse.json({ error: 'Please sign in again.' }, { status: 401 });
  if (!hasPermission(context.user.role, 'inventory.adjust')) return NextResponse.json({ error: 'You do not have permission to adjust inventory.' }, { status: 403 });
  const raw = await request.text();
  if (Buffer.byteLength(raw) > 16_384) return NextResponse.json({ error: 'Adjustment request is too large.' }, { status: 413 });
  let body: unknown = null;
  try { body = JSON.parse(raw); } catch { /* schema returns a safe error below */ }
  const parsed = adjustmentSchema.safeParse(body);
  if (!parsed.success) return NextResponse.json({ error: 'Check the product, location, quantity, cost, and reason.' }, { status: 400 });
  const session = context.database.client.startSession();
  try {
    let result: Awaited<ReturnType<typeof adjustStockInTransaction>> | undefined;
    await session.withTransaction(async () => {
      result = await adjustStockInTransaction(context.database, session, { id: context.user.id, role: context.user.role }, parsed.data);
    });
    if (!result) return NextResponse.json({ error: 'Adjustment could not be completed.' }, { status: 500 });
    return NextResponse.json({ adjustment: result }, { status: result.duplicate ? 200 : 201, headers: { 'Cache-Control': 'no-store' } });
  } catch (error) {
    const code = error instanceof Error ? error.message : '';
    if (code === 'ADJUSTMENT_ID_CONFLICT' || (error as { code?: number }).code === 11000) return NextResponse.json({ error: 'This adjustment ID conflicts with an existing adjustment.' }, { status: 409 });
    const messages: Record<string, { message: string; status: number }> = {
      ADJUSTMENT_NOT_AUTHORIZED: { message: 'Your role cannot adjust inventory.', status: 403 },
      DIVISION_UNAVAILABLE: { message: 'This business division is unavailable.', status: 400 },
      LOCATION_UNAVAILABLE: { message: 'Choose an active location in the selected division.', status: 400 },
      PRODUCT_UNAVAILABLE: { message: 'This product is unavailable or does not track stock.', status: 400 },
      PRODUCT_UNIT_UNAVAILABLE: { message: 'The product unit is not configured.', status: 400 },
      INVALID_ADJUSTMENT_QUANTITY: { message: 'Enter a non-zero quantity using the product unit precision.', status: 400 },
      INVALID_ADJUSTMENT_COST: { message: 'Enter a valid non-negative unit cost.', status: 400 },
      INSUFFICIENT_STOCK: { message: 'The decrease exceeds stock available after reservations and offline allocations.', status: 409 },
      STOCK_VALUE_RECONCILIATION_REQUIRED: { message: 'The current stock value needs reconciliation before this adjustment.', status: 409 }
    };
    if (messages[code]) return NextResponse.json({ error: messages[code].message }, { status: messages[code].status });
    return NextResponse.json({ error: 'Adjustment could not be completed. No stock was changed.' }, { status: 500 });
  } finally { await session.endSession(); }
}
