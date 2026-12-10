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
    const client = new MongoClient(uri, { appName: 'BlueWaterAquariumSyncConflictMigration', serverSelectionTimeoutMS: 7000 });
    try {
      await client.connect();
      const database = client.db(databaseName);
      await database.collection('sync_conflicts').createIndex(
        { userId: 1, status: 1, updatedAt: -1 },
        { name: 'ix_sync_conflicts_user_status_updated' }
      );
      await database.collection('schema_migrations').updateOne(
        { _id: '0011-sync-conflicts' },
        { $setOnInsert: { version: 11, appliedAt: new Date(), description: 'Add user-scoped synchronization conflict lookup index' } },
        { upsert: true }
      );
      process.stdout.write('User-scoped synchronization conflict index verified and migration 0011 recorded. No business records were modified.\n');
    } catch {
      process.stderr.write('Synchronization conflict migration failed. No business records were intentionally changed; review index and migration status.\n');
      process.exitCode = 1;
    } finally { await client.close(); }
  }
}
