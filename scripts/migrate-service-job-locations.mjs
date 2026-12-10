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
    const client = new MongoClient(uri, { appName: 'BlueWaterServiceJobLocationsMigration', serverSelectionTimeoutMS: 7000 });
    try {
      await client.connect();
      const database = client.db(databaseName);
      await database.collection('service_jobs').createIndex(
        { serviceLocationId: 1, scheduledAt: 1, status: 1 },
        { name: 'ix_service_jobs_location_schedule' }
      );
      await database.collection('schema_migrations').updateOne(
        { _id: '0020-service-job-locations' },
        { $setOnInsert: { version: 20, appliedAt: new Date(), description: 'Link new service jobs to saved customer locations' } },
        { upsert: true }
      );
      process.stdout.write('Service-job location lookup index verified and migration 0020 recorded. No business records were modified.\n');
    } catch {
      process.stderr.write('Service-job location migration failed. Review index and migration status; no business records were intentionally changed.\n');
      process.exitCode = 1;
    } finally {
      await client.close();
    }
  }
}
