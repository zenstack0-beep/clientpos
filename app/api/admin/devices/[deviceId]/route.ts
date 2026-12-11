import { NextResponse } from 'next/server';
import { z } from 'zod';
import { getAuthenticatedUser } from '@/lib/auth/current-user';
import { hasPermission } from '@/lib/auth/permissions';
import type { SyncDeviceRecord } from '@/modules/synchronization/devices';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const schema = z.object({ active: z.boolean() }).strict();

export async function PATCH(request: Request, { params }: { params: Promise<{ deviceId: string }> }) {
  const origin = request.headers.get('origin');
  if (origin) {
    try { if (new URL(origin).host !== new URL(request.url).host) return NextResponse.json({ error: 'Cross-origin request rejected.' }, { status: 403 }); }
    catch { return NextResponse.json({ error: 'Invalid request origin.' }, { status: 403 }); }
  }
  const context = await getAuthenticatedUser();
  if (!context) return NextResponse.json({ error: 'Please sign in again.' }, { status: 401 });
  if (!hasPermission(context.user.role, 'devices.manage')) return NextResponse.json({ error: 'You do not have permission to manage devices.' }, { status: 403 });
  const { deviceId } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(deviceId)) return NextResponse.json({ error: 'Device was not found.' }, { status: 404 });
  const raw = await request.text();
  if (Buffer.byteLength(raw) > 1_024) return NextResponse.json({ error: 'Device update is too large.' }, { status: 413 });
  let body: unknown = null;
  try { body = JSON.parse(raw); } catch { /* schema returns a safe error */ }
  const parsed = schema.safeParse(body);
  if (!parsed.success) return NextResponse.json({ error: 'Choose whether this device should be enabled or revoked.' }, { status: 400 });
  const devices = context.database.collection<SyncDeviceRecord>('sync_devices');
  const device = await devices.findOne({ _id: deviceId });
  if (!device) return NextResponse.json({ error: 'Device was not found.' }, { status: 404 });
  if (parsed.data.active) {
    const user = await context.database.collection('users').findOne({ id: device.userId, active: true }, { projection: { _id: 1 } });
    if (!user) return NextResponse.json({ error: 'Enable the staff account before restoring device access.' }, { status: 409 });
  }
  const now = new Date();
  await devices.updateOne({ _id: deviceId }, {
    $set: { active: parsed.data.active, updatedAt: now, ...(parsed.data.active ? { restoredAt: now } : { revokedAt: now, revokedByUserId: context.user.id }) },
    ...(parsed.data.active ? { $unset: { revokedAt: '', revokedByUserId: '' } } : {})
  });
  return NextResponse.json({ device: { id: deviceId, active: parsed.data.active, updatedAt: now } }, { headers: { 'Cache-Control': 'no-store' } });
}
