import type { ClientSession, Db, ObjectId } from 'mongodb';

export async function ensurePurchaseReturnIndexes(database: Db) {
  const returns = database.collection('purchase_returns');
  await returns.createIndex({ id: 1 }, { unique: true, name: 'uq_purchase_returns_id' });
  await returns.createIndex({ returnNumber: 1 }, { unique: true, name: 'uq_purchase_returns_number' });
  await returns.createIndex({ purchaseId: 1, occurredAt: -1 }, { name: 'ix_purchase_returns_history' });
  await returns.createIndex({ supplierId: 1, occurredAt: -1, createdAt: -1 }, { name: 'ix_purchase_returns_supplier_statement' });
}

export async function ensurePurchaseReturnVarianceAccount(database: Db, session: ClientSession, now = new Date()) {
  await database.collection<{ _id: ObjectId | string; id: string; code: string; name: string; type: string; active: boolean; system: boolean; createdAt: Date; updatedAt: Date }>('chart_of_accounts').updateOne(
    { id: 'account-5200' },
    { $setOnInsert: { _id: 'blue-water-system-account-5200', code: '5200', name: 'Purchase return valuation variance', type: 'expense', active: true, system: true, createdAt: now, updatedAt: now } },
    { upsert: true, session }
  );
}

export async function applyPurchaseReturnMigration(database: Db, session: ClientSession, now = new Date()) {
  await ensurePurchaseReturnVarianceAccount(database, session, now);
  await database.collection<{ _id: string; version: number; appliedAt: Date; description: string }>('schema_migrations').updateOne(
    { _id: '0010-purchase-returns' },
    { $setOnInsert: { version: 10, appliedAt: now, description: 'Add supplier purchase return indexes and cost variance account' } },
    { upsert: true, session }
  );
}
