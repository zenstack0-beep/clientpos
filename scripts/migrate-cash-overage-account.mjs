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
    const client = new MongoClient(uri, { appName: 'BlueWaterAquariumCashOverageAccountMigration', serverSelectionTimeoutMS: 7000 });
    try {
      await client.connect();
      const database = client.db(databaseName);
      const now = new Date();
      await database.collection('chart_of_accounts').updateOne(
        { id: 'account-4300' },
        { $setOnInsert: { id: 'account-4300', code: '4300', name: 'Cash overages', type: 'income', active: true, system: true, createdAt: now, updatedAt: now } },
        { upsert: true }
      );
      await database.collection('schema_migrations').updateOne(
        { _id: '0015-cash-overage-account' },
        { $setOnInsert: { version: 15, appliedAt: now, description: 'Add a separate cash-overage income account without reclassifying historical journals' } },
        { upsert: true }
      );
      process.stdout.write('Cash-overage income account verified and migration 0015 recorded. Historical journals were not changed.\n');
    } catch {
      process.stderr.write('Cash-overage account migration failed. Review account and migration status; no financial history was intentionally changed.\n');
      process.exitCode = 1;
    } finally { await client.close(); }
  }
}
