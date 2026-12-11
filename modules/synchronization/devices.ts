import type { Db, Document } from 'mongodb';

export type SyncDeviceRecord = Document & {
  _id: string;
  userId: string;
  label: string;
  active: boolean;
  registeredAt: Date;
  lastSeenAt: Date;
  updatedAt: Date;
  revokedAt?: Date;
};

export function isActiveSyncDevice(device: Pick<SyncDeviceRecord, 'userId' | 'active'> | null, userId: string): boolean {
  return Boolean(device && device.active && device.userId === userId);
}

export async function registerSyncDevice(database: Db, input: { deviceId: string; userId: string; label: string }) {
  const devices = database.collection<SyncDeviceRecord>('sync_devices');
  const now = new Date();
  const existing = await devices.findOne({ _id: input.deviceId });
  if (existing) {
    if (existing.userId !== input.userId) throw new Error('DEVICE_ID_IN_USE');
    if (!isActiveSyncDevice(existing, input.userId)) throw new Error('DEVICE_REVOKED');
    await devices.updateOne({ _id: input.deviceId, userId: input.userId, active: true }, { $set: { label: input.label, lastSeenAt: now, updatedAt: now } });
    return { status: 'active' as const, registeredAt: existing.registeredAt };
  }

  try {
    await devices.insertOne({
      _id: input.deviceId,
      userId: input.userId,
      label: input.label,
      active: true,
      registeredAt: now,
      lastSeenAt: now,
      updatedAt: now
    });
  } catch (error) {
    if ((error as { code?: number }).code !== 11000) throw error;
    const raced = await devices.findOne({ _id: input.deviceId });
    if (!raced || raced.userId !== input.userId) throw new Error('DEVICE_ID_IN_USE');
    if (!isActiveSyncDevice(raced, input.userId)) throw new Error('DEVICE_REVOKED');
    await devices.updateOne({ _id: input.deviceId, userId: input.userId, active: true }, { $set: { label: input.label, lastSeenAt: now, updatedAt: now } });
    return { status: 'active' as const, registeredAt: raced.registeredAt };
  }
  return { status: 'active' as const, registeredAt: now };
}

export async function authorizeSyncDevice(database: Db, userId: string, deviceId: string): Promise<boolean> {
  const now = new Date();
  const result = await database.collection<SyncDeviceRecord>('sync_devices').updateOne(
    { _id: deviceId, userId, active: true },
    { $set: { lastSeenAt: now, updatedAt: now } }
  );
  return result.matchedCount === 1;
}
