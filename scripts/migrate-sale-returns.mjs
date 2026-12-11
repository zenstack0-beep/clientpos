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
    const client = new MongoClient(uri, { appName: 'BlueWaterAquariumSaleReturnMigration', serverSelectionTimeoutMS: 7000 });
    try {
      await client.connect();
      const database = client.db(databaseName), returns = database.collection('sale_returns');
      await returns.createIndex({ id: 1 }, { unique: true, name: 'uq_sale_returns_id' });
      await returns.createIndex({ returnNumber: 1 }, { unique: true, name: 'uq_sale_returns_number' });
      await returns.createIndex({ saleId: 1, occurredAt: -1 }, { name: 'ix_sale_returns_sale_history' });
      const session = client.startSession();
      try {
        await session.withTransaction(async () => {
          await database.collection('chart_of_accounts').updateOne(
            { id: 'account-4100' },
            { $setOnInsert: { _id: 'blue-water-system-account-4100', id: 'account-4100', code: '4100', name: 'Sales returns and allowances', type: 'expense', active: true, system: true, contraRevenue: true, createdAt: new Date(), updatedAt: new Date() } },
            { upsert: true, session }
          );
          await database.collection('schema_migrations').updateOne(
            { _id: '0009-sale-returns' },
            { $setOnInsert: { version: 9, appliedAt: new Date(), description: 'Add sale return idempotency indexes and returns account' } },
            { upsert: true, session }
          );
        });
      } finally { await session.endSession(); }
      process.stdout.write('Sale-return indexes and account verified; migration 0009 recorded. No posted business records were modified.\n');
    } catch {
      process.stderr.write('Sale-return migration failed. No sales were intentionally changed; review index and migration status.\n');
      process.exitCode = 1;
    } finally { await client.close(); }
  }
}
