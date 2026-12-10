import { NextResponse } from 'next/server';
import { getAuthenticatedUser } from '@/lib/auth/current-user';
import { hasPermission } from '@/lib/auth/permissions';
import { farmTankStatusSchema } from '@/lib/validation/farm';
import { recordFarmTankStatus } from '@/modules/farm/tanks';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

function originAllowed(request: Request) {
  const origin = request.headers.get('origin');
  if (!origin) return true;
  try { return new URL(origin).host === new URL(request.url).host; } catch { return false; }
}

export async function PATCH(request: Request, { params }: { params: Promise<{ tankId: string }> }) {
  if (!originAllowed(request)) return NextResponse.json({ error: 'Cross-origin request rejected.' }, { status: 403 });
  const context = await getAuthenticatedUser();
  if (!context) return NextResponse.json({ error: 'Please sign in again.' }, { status: 401 });
  if (!hasPermission(context.user.role, 'farm.manage')) return NextResponse.json({ error: 'You do not have permission to update farm tanks.' }, { status: 403 });
  const { tankId } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(tankId)) return NextResponse.json({ error: 'The tank ID is invalid.' }, { status: 400 });
  const raw = await request.text();
  if (Buffer.byteLength(raw) > 16_384) return NextResponse.json({ error: 'Farm tank request is too large.' }, { status: 413 });
  let body: unknown = null;
  try { body = JSON.parse(raw); } catch { /* validation provides a safe response */ }
  const parsed = farmTankStatusSchema.safeParse(body);
  if (!parsed.success || parsed.data.tankId !== tankId) return NextResponse.json({ error: 'Check the farm tank status details.' }, { status: 400 });
  const session = context.database.client.startSession();
  try {
    let result: Awaited<ReturnType<typeof recordFarmTankStatus>> | undefined;
    await session.withTransaction(async () => {
      result = await recordFarmTankStatus(context.database, session, { id: context.user.id, role: context.user.role }, parsed.data);
    });
    return NextResponse.json({ result }, { headers: { 'Cache-Control': 'no-store' } });
  } catch (error) {
    const message = (error as Error).message;
    const errors: Record<string, [string, number]> = {
      FARM_NOT_AUTHORIZED: ['You are not authorized for farm records.', 403],
      FARM_TANK_UNAVAILABLE: ['The farm tank is unavailable.', 404],
      FARM_TANK_HAS_FISH: ['Move or harvest the tracked fish before deactivating this tank.', 409],
      FARM_TANK_STATUS_UNCHANGED: ['Choose a different tank status.', 400],
      FARM_TANK_EVENT_CONFLICT: ['This tank history event ID conflicts with an earlier event.', 409],
      FARM_TANK_CHANGED: ['The tank changed while this request was being saved. Reload and try again.', 409]
    };
    const [detail, status] = errors[message] || ['Farm tank status could not be saved.', 500];
    return NextResponse.json({ error: detail }, { status });
  } finally { await session.endSession(); }
}
