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
    const client = new MongoClient(uri, { appName: 'BlueWaterAquariumSyncDeviceMigration', serverSelectionTimeoutMS: 7000 });
    try {
      await client.connect();
      const database = client.db(databaseName);
      await database.collection('sync_devices').createIndex(
        { userId: 1, active: 1, lastSeenAt: -1 },
        { name: 'ix_sync_devices_user_active_seen' }
      );
      await database.collection('schema_migrations').updateOne(
        { _id: '0012-sync-devices' },
        { $setOnInsert: { version: 12, appliedAt: new Date(), description: 'Add owner-managed synchronization device lookup index' } },
        { upsert: true }
      );
      process.stdout.write('Synchronization device lookup index verified and migration 0012 recorded. No business records were modified.\n');
    } catch {
      process.stderr.write('Synchronization device migration failed. No business records were intentionally changed; review index and migration status.\n');
      process.exitCode = 1;
    } finally { await client.close(); }
  }
}
