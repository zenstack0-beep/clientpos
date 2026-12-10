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
    const client = new MongoClient(uri, { appName: 'BlueWaterProductHistoryMigration', serverSelectionTimeoutMS: 7000 });
    try {
      await client.connect();
      const database = client.db(databaseName);
      const history = database.collection('product_price_history');
      const events = database.collection('product_events');
      await history.createIndex({ id: 1 }, { unique: true, name: 'uq_product_price_history_id' });
      await history.createIndex({ productId: 1, occurredAt: -1 }, { name: 'ix_product_price_history_product' });
      await events.createIndex({ id: 1 }, { unique: true, name: 'uq_product_events_id' });
      await events.createIndex({ productId: 1 }, { name: 'ix_product_events_history' });
      await database.collection('schema_migrations').updateOne(
        { _id: '0022-product-history' },
        { $setOnInsert: { version: 22, appliedAt: new Date(), description: 'Add product metadata audit and price history indexes' } },
        { upsert: true }
      );
      process.stdout.write('Product history indexes verified and migration 0022 recorded. No business records were modified.\n');
    } catch {
      process.stderr.write('Product history migration failed. Review index and migration status; no business records were intentionally changed.\n');
      process.exitCode = 1;
    } finally {
      await client.close();
    }
  }
}
