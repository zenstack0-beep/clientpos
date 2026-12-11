import { NextResponse } from 'next/server';
import { getAuthenticatedUser } from '@/lib/auth/current-user';
import { serviceContractError } from '@/lib/http/service-contract-error';
import { serviceLocationCreateSchema } from '@/lib/validation/service-contracts';
import { createServiceLocation } from '@/modules/service/contracts';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const isAdministrator = (role: string) => role === 'owner' || role === 'manager';
function originAllowed(request: Request) {
  const origin = request.headers.get('origin');
  if (!origin) return true;
  try { return new URL(origin).host === new URL(request.url).host; } catch { return false; }
}

export async function GET(request: Request) {
  const context = await getAuthenticatedUser();
  if (!context) return NextResponse.json({ error: 'Please sign in again.' }, { status: 401 });
  if (!isAdministrator(context.user.role)) return NextResponse.json({ error: 'Only service managers and owners can view service locations.' }, { status: 403 });
  const customerId = new URL(request.url).searchParams.get('customerId');
  if (customerId && !/^[0-9a-f-]{36}$/i.test(customerId)) return NextResponse.json({ error: 'The customer ID is invalid.' }, { status: 400 });
  const filter = customerId ? { customerId } : {};
  const locations = await context.database.collection('service_locations').find(filter, {
    projection: { _id: 0, id: 1, customerId: 1, customerName: 1, name: 1, address: 1, contactName: 1, contactPhone: 1, accessNotes: 1, active: 1, revision: 1, createdAt: 1, updatedAt: 1 },
    sort: { customerName: 1, name: 1 }, limit: 300
  }).toArray();
  return NextResponse.json({ locations }, { headers: { 'Cache-Control': 'no-store' } });
}

export async function POST(request: Request) {
  if (!originAllowed(request)) return NextResponse.json({ error: 'Cross-origin request rejected.' }, { status: 403 });
  const context = await getAuthenticatedUser();
  if (!context) return NextResponse.json({ error: 'Please sign in again.' }, { status: 401 });
  if (!isAdministrator(context.user.role)) return NextResponse.json({ error: 'Only service managers and owners can manage service locations.' }, { status: 403 });
  const raw = await request.text();
  if (Buffer.byteLength(raw) > 16_384) return NextResponse.json({ error: 'Service location request is too large.' }, { status: 413 });
  let body: unknown = null;
  try { body = JSON.parse(raw); } catch { /* schema returns a safe error */ }
  const parsed = serviceLocationCreateSchema.safeParse(body);
  if (!parsed.success) return NextResponse.json({ error: 'Check the service location details.' }, { status: 400 });
  const session = context.database.client.startSession();
  try {
    let result: Awaited<ReturnType<typeof createServiceLocation>> | undefined;
    await session.withTransaction(async () => {
      result = await createServiceLocation(context.database, session, { id: context.user.id, name: context.user.name, role: context.user.role }, parsed.data);
    });
    return NextResponse.json(result, { status: result?.duplicate ? 200 : 201, headers: { 'Cache-Control': 'no-store' } });
  } catch (error) { return serviceContractError(error); }
  finally { await session.endSession(); }
}
