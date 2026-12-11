import { MongoClient } from 'mongodb';

if (!process.argv.includes('--backup-verified')) {
  process.stderr.write('Stop: verify a restorable backup, then rerun with --backup-verified. No database was changed.\n');
  process.exitCode = 2;
} else {
  const uri = process.env.MONGODB_URI;
  const databaseName = process.env.MONGODB_DATABASE;
  if (!uri || !databaseName || /(retailpro|pos360|thesmartpos)/i.test(databaseName)) {
    process.stderr.write('A dedicated Blue Water database configuration is required. No database was changed.\n');
    process.exitCode = 2;
  } else {
    const client = new MongoClient(uri, { appName: 'BlueWaterAquariumPurchaseReturnMigration', serverSelectionTimeoutMS: 7000 });
    try {
      await client.connect();
      const database = client.db(databaseName), returns = database.collection('purchase_returns');
      await returns.createIndex({ id: 1 }, { unique: true, name: 'uq_purchase_returns_id' });
      await returns.createIndex({ returnNumber: 1 }, { unique: true, name: 'uq_purchase_returns_number' });
      await returns.createIndex({ purchaseId: 1, occurredAt: -1 }, { name: 'ix_purchase_returns_history' });
      await returns.createIndex({ supplierId: 1, occurredAt: -1, createdAt: -1 }, { name: 'ix_purchase_returns_supplier_statement' });
      const session = client.startSession();
      try {
        await session.withTransaction(async () => {
          await database.collection('chart_of_accounts').updateOne(
            { id: 'account-5200' },
            { $setOnInsert: { id: 'account-5200', code: '5200', name: 'Purchase return valuation variance', type: 'expense', active: true, system: true, createdAt: new Date(), updatedAt: new Date() } },
            { upsert: true, session }
          );
          await database.collection('schema_migrations').updateOne(
            { _id: '0010-purchase-returns' },
            { $setOnInsert: { version: 10, appliedAt: new Date(), description: 'Add supplier purchase return indexes and cost variance account' } },
            { upsert: true, session }
          );
        });
      } finally { await session.endSession(); }
      process.stdout.write('Purchase return indexes and variance account verified; migration 0010 recorded. No posted business records were modified.\n');
    } catch {
      process.stderr.write('Purchase return migration failed. No posted business records were intentionally changed; review index and migration status.\n');
      process.exitCode = 1;
    } finally { await client.close(); }
  }
}
