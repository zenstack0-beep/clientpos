import { NextResponse } from 'next/server';
import { z } from 'zod';
import { getAuthenticatedUser } from '@/lib/auth/current-user';
import { decodeSyncCursor, encodeSyncCursor } from '@/modules/synchronization/cursor';
import { bootstrapPage, startBootstrap } from '@/modules/synchronization/bootstrap';
import { parseSyncReader } from '@/modules/synchronization/read';
import { authorizeSyncDevice } from '@/modules/synchronization/devices';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const requestSchema = z.object({ deviceId: z.string().uuid(), cursor: z.string().min(1).max(8192).optional() }).strict();
const sameOrigin = (request: Request) => {
  const origin = request.headers.get('origin');
  if (!origin) return true;
  try { return new URL(origin).host === new URL(request.url).host; } catch { return false; }
};

export async function POST(request: Request) {
  if (!sameOrigin(request)) return NextResponse.json({ error: 'Cross-origin request rejected.' }, { status: 403 });
  const context = await getAuthenticatedUser();
  if (!context) return NextResponse.json({ error: 'Please sign in again.' }, { status: 401 });
  const raw = await request.text();
  if (Buffer.byteLength(raw) > 12_000) return NextResponse.json({ error: 'Bootstrap request is too large.' }, { status: 413 });
  let body: unknown;
  try { body = JSON.parse(raw); } catch { body = null; }
  const parsed = requestSchema.safeParse(body);
  if (!parsed.success) return NextResponse.json({ error: 'Invalid bootstrap request.' }, { status: 400 });
  const reader = parseSyncReader(context.user);
  if (!await authorizeSyncDevice(context.database, reader.id, parsed.data.deviceId)) return NextResponse.json({ error: 'This device is not registered for synchronization.' }, { status: 403 });

  try {
    const page = parsed.data.cursor
      ? await (async () => {
        const cursor = decodeSyncCursor(parsed.data.cursor!, { purpose: 'bootstrap', userId: reader.id, role: reader.role, deviceId: parsed.data.deviceId });
        if (cursor.purpose !== 'bootstrap') throw new Error('CURSOR_INVALID');
        return bootstrapPage(context.database, reader, cursor);
      })()
      : await startBootstrap(context.database, reader, parsed.data.deviceId);
    return NextResponse.json({ entities: page.entities, nextCursor: page.cursor ? encodeSyncCursor(page.cursor) : null, pullCursor: page.pullCursor ? encodeSyncCursor(page.pullCursor) : null, done: page.cursor === null }, { headers: { 'Cache-Control': 'no-store' } });
  } catch (error) {
    const code = error instanceof Error ? error.message : '';
    if (code === 'CURSOR_INVALID') return NextResponse.json({ error: 'The bootstrap cursor is invalid.' }, { status: 400 });
    if (code === 'CURSOR_CONTEXT_CHANGED' || code === 'CURSOR_EXPIRED') return NextResponse.json({ error: 'Bootstrap must restart for this user, role, or device.' }, { status: 409 });
    return NextResponse.json({ error: 'Cloud bootstrap is temporarily unavailable.' }, { status: 503 });
  }
}
