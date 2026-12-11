import { NextResponse } from 'next/server';
import { getAuthenticatedUser } from '@/lib/auth/current-user';
import { farmBatchPriceSchema } from '@/lib/validation/farm-price';
import { canSetFarmSellingPrice, setFarmBatchSellingPrice } from '@/modules/farm/batches';

export const runtime = 'nodejs';
const reply = (body: object, status = 200) => NextResponse.json(body, { status, headers: { 'Cache-Control': 'no-store' } });

export async function PATCH(request: Request, { params }: { params: Promise<{ batchId: string }> }) {
  const origin = request.headers.get('origin');
  if (origin && origin !== new URL(request.url).origin) return reply({ error: 'Cross-origin request rejected.' }, 403);
  const context = await getAuthenticatedUser();
  if (!context) return reply({ error: 'Please sign in again.' }, 401);
  if (!canSetFarmSellingPrice(context.user.role)) return reply({ error: 'Only an owner or manager can set batch selling prices.' }, 403);
  const { batchId } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(batchId)) return reply({ error: 'The batch reference is invalid.' }, 400);
  const raw = await request.text();
  if (Buffer.byteLength(raw) > 1024) return reply({ error: 'Price request is too large.' }, 413);
  let body: unknown;
  try { body = JSON.parse(raw); } catch { return reply({ error: 'Enter a valid selling price.' }, 400); }
  const parsed = farmBatchPriceSchema.safeParse(body);
  if (!parsed.success) return reply({ error: 'Enter a selling price with no more than two decimal places.' }, 400);
  const { database, user } = context;
  const session = database.client.startSession();
  try {
    const sellingUnitPrice = await session.withTransaction(() => setFarmBatchSellingPrice(database, session, user, batchId, parsed.data.sellingUnitPrice));
    return reply({ sellingUnitPrice });
  } catch (error) {
    return error instanceof Error && error.message === 'FARM_BATCH_UNAVAILABLE'
      ? reply({ error: 'The Farm batch was not found.' }, 404)
      : reply({ error: 'Price update could not be confirmed. Reload and try again.' }, 503);
  } finally { await session.endSession(); }
}
