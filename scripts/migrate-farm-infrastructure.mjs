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
    const client = new MongoClient(uri, { appName: 'BlueWaterFarmInfrastructureMigration', serverSelectionTimeoutMS: 7000 });
    try {
      await client.connect();
      const database = client.db(databaseName);
      await database.collection('farm_tanks').createIndex({ id: 1 }, { unique: true, name: 'uq_farm_tanks_id' });
      await database.collection('farm_tanks').createIndex({ divisionId: 1, nameNormalized: 1 }, { unique: true, name: 'uq_farm_tanks_division_name' });
      await database.collection('farm_tanks').createIndex({ divisionId: 1, status: 1, name: 1 }, { name: 'ix_farm_tanks_status_name' });
      await database.collection('farm_tank_events').createIndex({ id: 1 }, { unique: true, name: 'uq_farm_tank_events_id' });
      await database.collection('farm_tank_events').createIndex({ tankId: 1, occurredAt: -1 }, { name: 'ix_farm_tank_events_history' });
      await database.collection('schema_migrations').updateOne(
        { _id: '0017-farm-infrastructure' },
        { $setOnInsert: { version: 17, appliedAt: new Date(), description: 'Add fish-farm tank registry and append-only tank history indexes' } },
        { upsert: true }
      );
      process.stdout.write('Farm tank indexes verified and migration 0017 recorded. No business records were modified.\n');
    } catch {
      process.stderr.write('Farm infrastructure migration failed. Review index and migration status; no business records were intentionally changed.\n');
      process.exitCode = 1;
    } finally {
      await client.close();
    }
  }
}
