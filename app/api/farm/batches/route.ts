import { NextResponse } from 'next/server';
import { getAuthenticatedUser } from '@/lib/auth/current-user';
import { hasPermission } from '@/lib/auth/permissions';
import { farmProductionSchema, farmMortalitySchema } from '@/lib/validation/farm';
import { canSetFarmSellingPrice, recordFarmMortality, recordFarmProduction } from '@/modules/farm/batches';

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
  if (!hasPermission(context.user.role, 'farm.manage')) return NextResponse.json({ error: 'You do not have permission to view farm records.' }, { status: 403 });
  const [batches, events] = await Promise.all([
    context.database.collection('fish_batches').find({ divisionId: 'fish-farm' }, { projection: { _id: 0, id: 1, batchCode: 1, species: 1, ...(canSetFarmSellingPrice(context.user.role) ? { sellingUnitPrice: 1 } : {}), tankLabel: 1, producedQuantity: 1, remainingQuantity: 1, costingStatus: 1, status: 1, occurredAt: 1 }, sort: { occurredAt: -1 }, limit: 200 }).toArray(),
    context.database.collection('farm_events').find({ divisionId: 'fish-farm' }, { projection: { _id: 0, id: 1, type: 1, batchId: 1, quantity: 1, reason: 1, notes: 1, occurredAt: 1 }, sort: { occurredAt: -1 }, limit: 100 }).toArray()
  ]);
  return NextResponse.json({ batches, events }, { headers: { 'Cache-Control': 'no-store' } });
}

export async function POST(request: Request) {
  if (!originAllowed(request)) return NextResponse.json({ error: 'Cross-origin request rejected.' }, { status: 403 });
  const context = await getAuthenticatedUser();
  if (!context) return NextResponse.json({ error: 'Please sign in again.' }, { status: 401 });
  if (!hasPermission(context.user.role, 'farm.manage')) return NextResponse.json({ error: 'You do not have permission to record farm activity.' }, { status: 403 });
  const raw = await request.text();
  if (Buffer.byteLength(raw) > 16_384) return NextResponse.json({ error: 'Farm record request is too large.' }, { status: 413 });
  let body: unknown = null;
  try { body = JSON.parse(raw); } catch { /* validation provides a safe response */ }
  const kind = body && typeof body === 'object' ? (body as { kind?: unknown }).kind : undefined;
  const parsed = kind === 'farm.production' ? farmProductionSchema.safeParse(body && typeof body === 'object' ? (body as { record?: unknown }).record : null) : kind === 'farm.mortality' ? farmMortalitySchema.safeParse(body && typeof body === 'object' ? (body as { record?: unknown }).record : null) : null;
  if (!parsed?.success) return NextResponse.json({ error: 'Check the farm record details.' }, { status: 400 });
  const session = context.database.client.startSession();
  try {
    let result: unknown;
    await session.withTransaction(async () => {
      result = kind === 'farm.production'
        ? await recordFarmProduction(context.database, session, { id: context.user.id, role: context.user.role }, parsed.data as ReturnType<typeof farmProductionSchema.parse>)
        : await recordFarmMortality(context.database, session, { id: context.user.id, role: context.user.role }, parsed.data as ReturnType<typeof farmMortalitySchema.parse>);
    });
    return NextResponse.json({ result }, { status: 201, headers: { 'Cache-Control': 'no-store' } });
  } catch (error) {
    const message = (error as Error).message;
    const errors: Record<string, [string, number]> = {
      FARM_PRICE_NOT_AUTHORIZED: ['Only an owner or manager can set batch selling prices.', 403],
      FARM_NOT_AUTHORIZED: ['You are not authorized for farm records.', 403],
      FARM_RECORD_CONFLICT: ['This record ID conflicts with an earlier operation.', 409],
      FARM_BATCH_UNAVAILABLE: ['The fish batch is unavailable.', 404],
      FARM_INSUFFICIENT_BATCH_STOCK: ['Mortality exceeds the batch quantity currently available.', 409],
      FARM_TANK_UNAVAILABLE: ['Choose an active farm tank.', 409],
      FARM_TANK_CHANGED: ['The tank changed while this record was being saved. Retry the operation.', 409],
      FARM_BATCH_TANK_MISMATCH: ['The selected tank does not match this fish batch.', 409],
      FARM_TANK_QUANTITY_CONFLICT: ['Tank fish counts no longer match the batch record. Review the tank before retrying.', 409],
      FARM_BATCH_CHANGED: ['The batch changed while this record was being saved. Reload and retry.', 409]
    };
    const duplicate = (error as { code?: number }).code === 11000;
    const [detail, status] = errors[message] || (duplicate ? ['A batch with this code already exists.', 409] : ['Farm activity could not be recorded. No farm quantity was changed.', 500]);
    return NextResponse.json({ error: detail }, { status });
  } finally { await session.endSession(); }
}
