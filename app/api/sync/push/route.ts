import { NextResponse } from 'next/server';
import { getAuthenticatedUser } from '@/lib/auth/current-user';
import { pushOperations } from '@/modules/synchronization/push';
import { syncPushSchema } from '@/lib/validation/sync';
import { authorizeSyncDevice } from '@/modules/synchronization/devices';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST(request: Request) {
  const origin = request.headers.get('origin');
  if (origin) {
    try { if (new URL(origin).host !== new URL(request.url).host) return NextResponse.json({ error: 'Cross-origin request rejected.' }, { status: 403 }); }
    catch { return NextResponse.json({ error: 'Invalid request origin.' }, { status: 403 }); }
  }
  const context = await getAuthenticatedUser();
  if (!context) return NextResponse.json({ error: 'Please sign in again.' }, { status: 401 });
  const raw = await request.text();
  if (Buffer.byteLength(raw) > 1_000_000) return NextResponse.json({ error: 'Sync batch is too large.' }, { status: 413 });
  let body: unknown = null;
  try { body = JSON.parse(raw); } catch { /* handled by the schema below */ }
  const parsed = syncPushSchema.safeParse(body);
  if (!parsed.success) return NextResponse.json({ error: 'Invalid sync batch.' }, { status: 400 });
  if (!await authorizeSyncDevice(context.database, context.user.id, parsed.data.deviceId)) return NextResponse.json({ error: 'This device is not registered for synchronization.' }, { status: 403 });
  const results = await pushOperations(context.database, { id: context.user.id, name: context.user.name, role: context.user.role }, parsed.data.operations, parsed.data.deviceId);
  return NextResponse.json({ results }, { headers: { 'Cache-Control': 'no-store' } });
}
