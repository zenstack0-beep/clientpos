import type { ClientSession, Db } from 'mongodb';

export async function ensureSyncDeviceIndexes(database: Db) {
  await database.collection('sync_devices').createIndex(
    { userId: 1, active: 1, lastSeenAt: -1 },
    { name: 'ix_sync_devices_user_active_seen' }
  );
}

export async function recordSyncDeviceMigration(database: Db, session: ClientSession, now = new Date()) {
  await database.collection<{ _id: string; version: number; appliedAt: Date; description: string }>('schema_migrations').updateOne(
    { _id: '0012-sync-devices' },
    { $setOnInsert: { version: 12, appliedAt: now, description: 'Add owner-managed synchronization device lookup index' } },
    { upsert: true, session }
  );
}
