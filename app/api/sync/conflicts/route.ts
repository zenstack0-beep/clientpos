import { NextResponse } from 'next/server';
import { getAuthenticatedUser } from '@/lib/auth/current-user';
import { z } from 'zod';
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
  if (Buffer.byteLength(raw) > 2_048) return NextResponse.json({ error: 'Conflict request is too large.' }, { status: 413 });
  let body: unknown = null;
  try { body = JSON.parse(raw); } catch { /* schema below returns a safe error */ }
  const parsed = z.object({ deviceId: z.string().uuid() }).strict().safeParse(body);
  if (!parsed.success) return NextResponse.json({ error: 'Invalid synchronization conflict request.' }, { status: 400 });
  if (!await authorizeSyncDevice(context.database, context.user.id, parsed.data.deviceId)) return NextResponse.json({ error: 'This device is not registered for synchronization.' }, { status: 403 });
  try {
    const conflicts = await context.database.collection('sync_conflicts').find(
      { userId: context.user.id, status: { $in: ['conflict', 'rejected'] } },
      { projection: { _id: 0, operationId: 1, kind: 1, divisionId: 1, status: 1, message: 1, attempts: 1, createdAt: 1, updatedAt: 1 }, sort: { updatedAt: -1 }, limit: 100 }
    ).toArray();
    return NextResponse.json({ conflicts }, { headers: { 'Cache-Control': 'no-store' } });
  } catch {
    return NextResponse.json({ error: 'Synchronization conflicts are temporarily unavailable.' }, { status: 503 });
  }
}
