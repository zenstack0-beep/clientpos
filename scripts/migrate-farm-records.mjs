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
    const client = new MongoClient(uri, { appName: 'BlueWaterAquariumFarmMigration', serverSelectionTimeoutMS: 7000 });
    try {
      await client.connect();
      const database = client.db(databaseName);
      await database.collection('fish_batches').createIndex({ id: 1 }, { unique: true, name: 'uq_fish_batches_id' });
      await database.collection('fish_batches').createIndex({ batchCodeNormalized: 1 }, { unique: true, name: 'uq_fish_batches_code' });
      await database.collection('fish_batches').createIndex({ divisionId: 1, occurredAt: -1 }, { name: 'ix_fish_batches_history' });
      await database.collection('farm_events').createIndex({ id: 1 }, { unique: true, name: 'uq_farm_events_id' });
      await database.collection('farm_events').createIndex({ divisionId: 1, occurredAt: -1 }, { name: 'ix_farm_events_history' });
      await database.collection('farm_events').createIndex({ batchId: 1, occurredAt: -1 }, { name: 'ix_farm_events_batch_history' });
      await database.collection('schema_migrations').updateOne(
        { _id: '0008-farm-records' },
        { $setOnInsert: { version: 8, appliedAt: new Date(), description: 'Add fish batch and immutable farm event indexes' } },
        { upsert: true }
      );
      process.stdout.write('Farm record indexes verified and migration 0008 recorded. No business records were modified.\n');
    } catch {
      process.stderr.write('Farm record migration failed. No business records are intentionally changed; review database indexes and migration status.\n');
      process.exitCode = 1;
    } finally {
      await client.close();
    }
  }
}
