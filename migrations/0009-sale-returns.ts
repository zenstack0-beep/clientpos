import type { ClientSession, Db, ObjectId } from 'mongodb';

export async function ensureSaleReturnIndexes(database: Db) {
  const returns = database.collection('sale_returns');
  await returns.createIndex({ id: 1 }, { unique: true, name: 'uq_sale_returns_id' });
  await returns.createIndex({ returnNumber: 1 }, { unique: true, name: 'uq_sale_returns_number' });
  await returns.createIndex({ saleId: 1, occurredAt: -1 }, { name: 'ix_sale_returns_sale_history' });
}

export async function ensureSaleReturnAccount(database: Db, session: ClientSession, now = new Date()) {
  await database.collection<{ _id: ObjectId | string; id: string; code: string; name: string; type: string; active: boolean; system: boolean; contraRevenue: boolean; createdAt: Date; updatedAt: Date }>('chart_of_accounts').updateOne(
    { id: 'account-4100' },
    { $setOnInsert: { _id: 'blue-water-system-account-4100', code: '4100', name: 'Sales returns and allowances', type: 'expense', active: true, system: true, contraRevenue: true, createdAt: now, updatedAt: now } },
    { upsert: true, session }
  );
}

export async function applySaleReturnMigration(database: Db, session: ClientSession, now = new Date()) {
  await ensureSaleReturnAccount(database, session, now);
  await database.collection<{ _id: string; version: number; appliedAt: Date; description: string }>('schema_migrations').updateOne(
    { _id: '0009-sale-returns' },
    { $setOnInsert: { version: 9, appliedAt: now, description: 'Add sale return idempotency indexes and returns account' } },
    { upsert: true, session }
  );
}
