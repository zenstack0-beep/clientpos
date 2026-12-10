import { NextResponse } from 'next/server';
import { getAuthenticatedUser } from '@/lib/auth/current-user';
import { hasPermission } from '@/lib/auth/permissions';
import type { SyncDeviceRecord } from '@/modules/synchronization/devices';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET() {
  const context = await getAuthenticatedUser();
  if (!context) return NextResponse.json({ error: 'Please sign in again.' }, { status: 401 });
  if (!hasPermission(context.user.role, 'devices.manage')) return NextResponse.json({ error: 'You do not have permission to manage devices.' }, { status: 403 });
  const [devices, users] = await Promise.all([
    context.database.collection<SyncDeviceRecord>('sync_devices').find({}, { projection: { _id: 1, userId: 1, label: 1, active: 1, registeredAt: 1, lastSeenAt: 1, revokedAt: 1 }, sort: { lastSeenAt: -1 }, limit: 500 }).toArray(),
    context.database.collection('users').find({}, { projection: { _id: 0, id: 1, name: 1, username: 1 }, limit: 500 }).toArray()
  ]);
  const usersById = new Map(users.map(user => [user.id, user]));
  return NextResponse.json({ devices: devices.map(device => ({ id: device._id, label: device.label, active: device.active, registeredAt: device.registeredAt, lastSeenAt: device.lastSeenAt, revokedAt: device.revokedAt || null, user: usersById.get(device.userId) || null })) }, { headers: { 'Cache-Control': 'no-store' } });
}
