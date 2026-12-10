import { NextResponse } from 'next/server';
import { getAuthenticatedUser } from '@/lib/auth/current-user';
import { parseSyncReader, getSyncReadPlan } from '@/modules/synchronization/read';
import { z } from 'zod';
import { authorizeSyncDevice } from '@/modules/synchronization/devices';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const schema = z.object({ deviceId: z.string().uuid() }).strict();

export async function POST(request: Request) {
  const origin = request.headers.get('origin');
  if (origin) {
    try { if (new URL(origin).host !== new URL(request.url).host) return NextResponse.json({ error: 'Cross-origin request rejected.' }, { status: 403 }); }
    catch { return NextResponse.json({ error: 'Invalid request origin.' }, { status: 403 }); }
  }
  const context = await getAuthenticatedUser();
  if (!context) return NextResponse.json({ error: 'Please sign in again.' }, { status: 401 });
  const raw = await request.text();
  if (Buffer.byteLength(raw) > 2_048) return NextResponse.json({ error: 'Status request is too large.' }, { status: 413 });
  let body: unknown = null;
  try { body = JSON.parse(raw); } catch { /* schema below returns a safe error */ }
  const parsed = schema.safeParse(body);
  if (!parsed.success) return NextResponse.json({ error: 'Invalid synchronization status request.' }, { status: 400 });
  if (!await authorizeSyncDevice(context.database, context.user.id, parsed.data.deviceId)) return NextResponse.json({ error: 'This device is not registered for synchronization.' }, { status: 403 });
  try {
    const [acceptedOperations, openConflicts, latestReceipt, readPlan] = await Promise.all([
      context.database.collection('sync_operations').countDocuments({ userId: context.user.id }),
      context.database.collection('sync_conflicts').countDocuments({ userId: context.user.id, status: { $in: ['conflict', 'rejected'] } }),
      context.database.collection('sync_operations').findOne({ userId: context.user.id }, { projection: { _id: 0, createdAt: 1 }, sort: { createdAt: -1 } }),
      getSyncReadPlan(context.database, parseSyncReader(context.user))
    ]);
    return NextResponse.json({ acceptedOperations, openConflicts, lastAcknowledgedAt: latestReceipt?.createdAt || null, readableCollections: readPlan.map(policy => policy.collection) }, { headers: { 'Cache-Control': 'no-store' } });
  } catch {
    return NextResponse.json({ error: 'Synchronization status is temporarily unavailable.' }, { status: 503 });
  }
}
