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
    const client = new MongoClient(uri, { appName: 'BlueWaterAquariumInventoryHistoryMigration', serverSelectionTimeoutMS: 7000 });
    try {
      await client.connect();
      const database = client.db(databaseName);
      await database.collection('inventory_movements').createIndex(
        { locationId: 1, occurredAt: -1, createdAt: -1 },
        { name: 'ix_inventory_location_history' }
      );
      await database.collection('schema_migrations').updateOne(
        { _id: '0013-inventory-history' },
        { $setOnInsert: { version: 13, appliedAt: new Date(), description: 'Index recent inventory movement history by permitted location' } },
        { upsert: true }
      );
      process.stdout.write('Inventory movement history index verified and migration 0013 recorded. No business records were modified.\n');
    } catch {
      process.stderr.write('Inventory history migration failed. No business records were intentionally changed; review index and migration status.\n');
      process.exitCode = 1;
    } finally { await client.close(); }
  }
}
