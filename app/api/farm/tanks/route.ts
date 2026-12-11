import { NextResponse } from 'next/server';
import { getAuthenticatedUser } from '@/lib/auth/current-user';
import { hasPermission } from '@/lib/auth/permissions';
import { farmTankCreateSchema } from '@/lib/validation/farm';
import { recordFarmTank } from '@/modules/farm/tanks';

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
  if (!hasPermission(context.user.role, 'farm.manage')) return NextResponse.json({ error: 'You do not have permission to view farm tanks.' }, { status: 403 });
  const [tanks, events] = await Promise.all([
    context.database.collection('farm_tanks').find({ divisionId: 'fish-farm' }, { projection: { _id: 0, payloadHash: 0 }, sort: { name: 1 }, limit: 300 }).toArray(),
    context.database.collection('farm_tank_events').find({ divisionId: 'fish-farm' }, { projection: { _id: 0, payloadHash: 0 }, sort: { occurredAt: -1 }, limit: 100 }).toArray()
  ]);
  return NextResponse.json({
    tanks: tanks.map(tank => ({ ...tank, capacityLitres: String(tank.capacityLitres || '0') })),
    events: events.map(event => ({ ...event, ...(event.capacityLitres !== undefined ? { capacityLitres: String(event.capacityLitres) } : {}) }))
  }, { headers: { 'Cache-Control': 'no-store' } });
}

export async function POST(request: Request) {
  if (!originAllowed(request)) return NextResponse.json({ error: 'Cross-origin request rejected.' }, { status: 403 });
  const context = await getAuthenticatedUser();
  if (!context) return NextResponse.json({ error: 'Please sign in again.' }, { status: 401 });
  if (!hasPermission(context.user.role, 'farm.manage')) return NextResponse.json({ error: 'You do not have permission to create farm tanks.' }, { status: 403 });
  const raw = await request.text();
  if (Buffer.byteLength(raw) > 16_384) return NextResponse.json({ error: 'Farm tank request is too large.' }, { status: 413 });
  let body: unknown = null;
  try { body = JSON.parse(raw); } catch { /* validation provides a safe response */ }
  const parsed = farmTankCreateSchema.safeParse(body);
  if (!parsed.success) return NextResponse.json({ error: 'Check the farm tank details.' }, { status: 400 });
  const session = context.database.client.startSession();
  try {
    let result: Awaited<ReturnType<typeof recordFarmTank>> | undefined;
    await session.withTransaction(async () => {
      result = await recordFarmTank(context.database, session, { id: context.user.id, role: context.user.role }, parsed.data);
    });
    return NextResponse.json({ result }, { status: result?.duplicate ? 200 : 201, headers: { 'Cache-Control': 'no-store' } });
  } catch (error) {
    const message = (error as Error).message;
    const errors: Record<string, [string, number]> = {
      FARM_NOT_AUTHORIZED: ['You are not authorized for farm records.', 403],
      FARM_TANK_ID_CONFLICT: ['This tank ID conflicts with an earlier record.', 409]
    };
    const duplicate = (error as { code?: number }).code === 11000;
    const [detail, status] = errors[message] || (duplicate ? ['A farm tank with this name already exists.', 409] : ['Farm tank could not be saved.', 500]);
    return NextResponse.json({ error: detail }, { status });
  } finally { await session.endSession(); }
}
