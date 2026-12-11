import type { ClientSession, Db } from 'mongodb';

export async function ensureSyncConflictIndexes(database: Db) {
  await database.collection('sync_conflicts').createIndex(
    { userId: 1, status: 1, updatedAt: -1 },
    { name: 'ix_sync_conflicts_user_status_updated' }
  );
}

export async function recordSyncConflictMigration(database: Db, session: ClientSession, now = new Date()) {
  await database.collection<{ _id: string; version: number; appliedAt: Date; description: string }>('schema_migrations').updateOne(
    { _id: '0011-sync-conflicts' },
    { $setOnInsert: { version: 11, appliedAt: now, description: 'Add user-scoped synchronization conflict lookup index' } },
    { upsert: true, session }
  );
}
