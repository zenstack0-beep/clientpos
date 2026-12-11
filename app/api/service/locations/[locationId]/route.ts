import { NextResponse } from 'next/server';
import { getAuthenticatedUser } from '@/lib/auth/current-user';
import { serviceContractError } from '@/lib/http/service-contract-error';
import { serviceLocationUpdateSchema } from '@/lib/validation/service-contracts';
import { updateServiceLocation } from '@/modules/service/contracts';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

function originAllowed(request: Request) {
  const origin = request.headers.get('origin');
  if (!origin) return true;
  try { return new URL(origin).host === new URL(request.url).host; } catch { return false; }
}

export async function PATCH(request: Request, { params }: { params: Promise<{ locationId: string }> }) {
  if (!originAllowed(request)) return NextResponse.json({ error: 'Cross-origin request rejected.' }, { status: 403 });
  const context = await getAuthenticatedUser();
  if (!context) return NextResponse.json({ error: 'Please sign in again.' }, { status: 401 });
  if (!['owner', 'manager'].includes(context.user.role)) return NextResponse.json({ error: 'Only service managers and owners can update service locations.' }, { status: 403 });
  const { locationId } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(locationId)) return NextResponse.json({ error: 'The service location ID is invalid.' }, { status: 400 });
  const raw = await request.text();
  if (Buffer.byteLength(raw) > 16_384) return NextResponse.json({ error: 'Service location update is too large.' }, { status: 413 });
  let body: unknown = null;
  try { body = JSON.parse(raw); } catch { /* schema returns a safe error */ }
  const parsed = serviceLocationUpdateSchema.safeParse(body);
  if (!parsed.success || parsed.data.locationId !== locationId) return NextResponse.json({ error: 'Check the service location changes.' }, { status: 400 });
  const session = context.database.client.startSession();
  try {
    let result: Awaited<ReturnType<typeof updateServiceLocation>> | undefined;
    await session.withTransaction(async () => {
      result = await updateServiceLocation(context.database, session, { id: context.user.id, name: context.user.name, role: context.user.role }, parsed.data);
    });
    return NextResponse.json(result, { headers: { 'Cache-Control': 'no-store' } });
  } catch (error) { return serviceContractError(error); }
  finally { await session.endSession(); }
}
