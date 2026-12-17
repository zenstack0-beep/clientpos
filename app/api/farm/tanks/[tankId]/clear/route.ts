import { NextResponse } from 'next/server';
import { z } from 'zod';
import { getAuthenticatedUser } from '@/lib/auth/current-user';
import { canClearFarmTank, clearFarmTank, tankClearSchema } from '@/modules/farm/clear-tank';

export const runtime = 'nodejs';

export async function POST(request: Request, context: { params: Promise<{ tankId: string }> }) {
  const origin = request.headers.get('origin');
  if (origin !== new URL(request.url).origin) return NextResponse.json({ error: 'Cross-origin request rejected.' }, { status: 403 });
  const auth = await getAuthenticatedUser();
  if (!auth) return NextResponse.json({ error: 'Please sign in again.' }, { status: 401 });
  if (!canClearFarmTank(auth.user.role)) return NextResponse.json({ error: 'You do not have permission to clear a tank.' }, { status: 403 });
  const tank = z.string().uuid().safeParse((await context.params).tankId);
  const raw = await request.text();
  if (Buffer.byteLength(raw) > 24_000) return NextResponse.json({ error: 'Too many batches to clear at once.' }, { status: 413 });
  let body: unknown;
  try { body = JSON.parse(raw); } catch { /* reported by validation below */ }
  const parsed = tankClearSchema.safeParse(body);
  if (!tank.success || !parsed.success) return NextResponse.json({ error: 'Check the tank, batches and removal reason.' }, { status: 400 });
  const session = auth.database.client.startSession();
  try {
    const result = await session.withTransaction(() => clearFarmTank(auth.database, session, auth.user, tank.data, parsed.data));
    return NextResponse.json(result, { headers: { 'Cache-Control': 'no-store' } });
  } catch (error) {
    const message = (error as Error).message;
    if (message === 'FARM_CLEAR_UNAVAILABLE' || message === 'FARM_CLEAR_STALE') return NextResponse.json({ error: 'Tank or batch counts changed or do not match. Reload and review before clearing.' }, { status: 409 });
    if (message === 'FARM_CLEAR_CONFLICT' || (error as { code?: number }).code === 11000) return NextResponse.json({ error: 'Removal reference conflicts with another record. Reload and check Tank history.' }, { status: 409 });
    return NextResponse.json({ error: 'Could not confirm removal. Retry this same request or check Tank history.' }, { status: 503 });
  } finally { await session.endSession(); }
}
