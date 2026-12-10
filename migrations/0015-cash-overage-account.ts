import type { ClientSession, Db } from 'mongodb';

export async function applyCashOverageAccountMigration(database: Db, session: ClientSession, now = new Date()) {
  await database.collection('chart_of_accounts').updateOne(
    { id: 'account-4300' },
    { $setOnInsert: { id: 'account-4300', code: '4300', name: 'Cash overages', type: 'income', active: true, system: true, createdAt: now, updatedAt: now } },
    { upsert: true, session }
  );
  await database.collection<{ _id: string; version: number; appliedAt: Date; description: string }>('schema_migrations').updateOne(
    { _id: '0015-cash-overage-account' },
    { $setOnInsert: { version: 15, appliedAt: now, description: 'Add a separate cash-overage income account without reclassifying historical journals' } },
    { upsert: true, session }
  );
}
