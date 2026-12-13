import { NextResponse } from 'next/server';
import { getAuthenticatedUser } from '@/lib/auth/current-user';
import { hasPermission } from '@/lib/auth/permissions';
import { transferCommandSchema } from '@/lib/validation/transfer';
import { transferCommandInTransaction } from '@/modules/inventory/transfer';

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
  if (!hasPermission(context.user.role, 'inventory.transfer')) return NextResponse.json({ error: 'You do not have permission to view inventory transfers.' }, { status: 403 });
  const transfers = await context.database.collection('inventory_transfers').find({}, {
    projection: { _id: 0, id: 1, transferNumber: 1, batchNumber: 1, divisionId: 1, sourceLocationId: 1, sourceLocationName: 1, destinationLocationId: 1, destinationLocationName: 1, productId: 1, productName: 1, sku: 1, unitId: 1, quantity: 1, unitCost: 1, totalCost: 1, status: 1, originMode: 1, occurredAt: 1, createdAt: 1 },
    sort: { occurredAt: -1, createdAt: -1 }, limit: 100
  }).toArray();
  return NextResponse.json({ transfers: transfers.map(row => ({ ...row, quantity: String(row.quantity), unitCost: String(row.unitCost), totalCost: String(row.totalCost) })) }, { headers: { 'Cache-Control': 'no-store' } });
}

export async function POST(request: Request) {
  if (!originAllowed(request)) return NextResponse.json({ error: 'Cross-origin request rejected.' }, { status: 403 });
  const context = await getAuthenticatedUser();
  if (!context) return NextResponse.json({ error: 'Please sign in again.' }, { status: 401 });
  if (!hasPermission(context.user.role, 'inventory.transfer')) return NextResponse.json({ error: 'You do not have permission to transfer inventory.' }, { status: 403 });
  const raw = await request.text();
  if (Buffer.byteLength(raw) > 16_384) return NextResponse.json({ error: 'Transfer request is too large.' }, { status: 413 });
  let body: unknown = null;
  try { body = JSON.parse(raw); } catch { /* schema returns a safe error below */ }
  const parsed = transferCommandSchema.safeParse(body);
  if (!parsed.success) return NextResponse.json({ error: 'Check the locations and item quantities. Use one line per product.' }, { status: 400 });
  const session = context.database.client.startSession();
  try {
    let result: Awaited<ReturnType<typeof transferCommandInTransaction>> | undefined;
    await session.withTransaction(async () => {
      result = await transferCommandInTransaction(context.database, session, { id: context.user.id, role: context.user.role }, parsed.data);
    });
    if (!result) return NextResponse.json({ error: 'Transfer could not be completed.' }, { status: 500 });
    return NextResponse.json({ transfer: result }, { status: result.duplicate ? 200 : 201, headers: { 'Cache-Control': 'no-store' } });
  } catch (error) {
    const code = error instanceof Error ? error.message : '';
    if (code === 'TRANSFER_ID_CONFLICT' || (error as { code?: number }).code === 11000) return NextResponse.json({ error: 'This transfer ID conflicts with an existing transfer.' }, { status: 409 });
    const messages: Record<string, { message: string; status: number }> = {
      TRANSFER_NOT_AUTHORIZED: { message: 'Your role cannot transfer inventory.', status: 403 },
      DIVISION_UNAVAILABLE: { message: 'This business division is unavailable.', status: 400 },
      LOCATION_UNAVAILABLE: { message: 'Choose active locations that belong to their respective divisions.', status: 400 },
      PRODUCT_UNAVAILABLE: { message: 'This product is unavailable or does not track stock.', status: 400 },
      PRODUCT_UNIT_UNAVAILABLE: { message: 'The product unit is not configured.', status: 400 },
      TRANSFER_LOCATIONS_MUST_DIFFER: { message: 'Choose two different locations.', status: 400 },
      INVALID_TRANSFER_QUANTITY: { message: 'Enter a valid transfer quantity.', status: 400 },
      INSUFFICIENT_STOCK: { message: 'Available stock at the source location is not sufficient.', status: 409 }
    };
    if (messages[code]) return NextResponse.json({ error: messages[code].message }, { status: messages[code].status });
    return NextResponse.json({ error: 'Transfer could not be completed. No stock was moved.' }, { status: 500 });
  } finally { await session.endSession(); }
}
