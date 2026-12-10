import { NextResponse } from 'next/server';
import { z } from 'zod';
import { getAuthenticatedUser } from '@/lib/auth/current-user';
import { registerSyncDevice } from '@/modules/synchronization/devices';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const schema = z.object({ deviceId: z.string().uuid(), label: z.string().trim().min(2).max(80) }).strict();

export async function POST(request: Request) {
  const origin = request.headers.get('origin');
  if (origin) {
    try { if (new URL(origin).host !== new URL(request.url).host) return NextResponse.json({ error: 'Cross-origin request rejected.' }, { status: 403 }); }
    catch { return NextResponse.json({ error: 'Invalid request origin.' }, { status: 403 }); }
  }
  const context = await getAuthenticatedUser();
  if (!context) return NextResponse.json({ error: 'Please sign in again.' }, { status: 401 });
  const raw = await request.text();
  if (Buffer.byteLength(raw) > 2_048) return NextResponse.json({ error: 'Device request is too large.' }, { status: 413 });
  let body: unknown = null;
  try { body = JSON.parse(raw); } catch { /* schema returns a safe error */ }
  const parsed = schema.safeParse(body);
  if (!parsed.success) return NextResponse.json({ error: 'Invalid device registration.' }, { status: 400 });
  try {
    const device = await registerSyncDevice(context.database, { ...parsed.data, userId: context.user.id });
    return NextResponse.json(device, { headers: { 'Cache-Control': 'no-store' } });
  } catch (error) {
    const code = error instanceof Error ? error.message : '';
    if (code === 'DEVICE_REVOKED') return NextResponse.json({ code, error: 'This device was revoked. Ask an owner to restore its sync access.' }, { status: 403 });
    if (code === 'DEVICE_ID_IN_USE') return NextResponse.json({ code, error: 'This device identifier belongs to another account.' }, { status: 409 });
    return NextResponse.json({ error: 'Device registration is temporarily unavailable.' }, { status: 503 });
  }
}
