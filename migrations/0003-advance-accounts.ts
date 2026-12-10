import type { ClientSession, Db } from 'mongodb';

const accounts = [
  { id: 'account-1300', code: '1300', name: 'Supplier advances', type: 'asset', active: true, system: true },
  { id: 'account-2100', code: '2100', name: 'Customer advances', type: 'liability', active: true, system: true }
];

export async function applyAdvanceAccountsMigration(database: Db, session: ClientSession, now = new Date()) {
  const chart = database.collection('chart_of_accounts');
  for (const account of accounts) await chart.updateOne({ id: account.id }, { $setOnInsert: { ...account, createdAt: now, updatedAt: now } }, { upsert: true, session });
  await database.collection<{ _id: string; version: number; appliedAt: Date; description: string }>('schema_migrations').updateOne(
    { _id: '0003-advance-accounts' },
    { $setOnInsert: { version: 3, appliedAt: now, description: 'Add customer and supplier advance accounts' } },
    { upsert: true, session }
  );
}
