import type { ClientSession, Db, ObjectId } from 'mongodb';

export const chequeClearingAccountId = 'account-1030';

export async function applyChequeClearingMigration(database: Db, session: ClientSession, now = new Date()) {
  await database.collection<{ _id: ObjectId | string; id: string }>('chart_of_accounts').updateOne(
    { id: chequeClearingAccountId },
    { $setOnInsert: { _id: 'blue-water-system-account-1030', code: '1030', name: 'Cheques received / clearing', type: 'asset', active: true, system: true, createdAt: now, updatedAt: now } },
    { upsert: true, session }
  );
  await database.collection<{ _id: string }>('schema_migrations').updateOne(
    { _id: '0025-cheque-clearing-account' },
    { $setOnInsert: { version: 25, appliedAt: now, description: 'Add Shop cheque clearing account' } },
    { upsert: true, session }
  );
}
