import type { ClientSession, Db } from 'mongodb';

export async function seedUserAdministrationLock(database: Db, session: ClientSession, now = new Date()) {
  await database.collection<{ _id: string; revision: number; createdAt: Date; updatedAt: Date }>('system_locks').updateOne(
    { _id: 'user-administration' },
    { $setOnInsert: { revision: 0, createdAt: now, updatedAt: now } },
    { upsert: true, session }
  );
  await database.collection<{ _id: string; version: number; appliedAt: Date; description: string }>('schema_migrations').updateOne(
    { _id: '0005-user-administration-lock' },
    { $setOnInsert: { version: 5, appliedAt: now, description: 'Add serialized staff-access change lock' } },
    { upsert: true, session }
  );
}
