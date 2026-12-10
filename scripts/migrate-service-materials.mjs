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
    const client = new MongoClient(uri, { appName: 'BlueWaterServiceMaterialsMigration', serverSelectionTimeoutMS: 7000 });
    try {
      await client.connect();
      const database = client.db(databaseName);
      const issues = database.collection('service_material_issues');
      await issues.createIndex({ id: 1 }, { unique: true, name: 'uq_service_material_issues_id' });
      await issues.createIndex({ jobId: 1, occurredAt: -1 }, { name: 'ix_service_material_issues_job_history' });
      await database.collection('schema_migrations').updateOne(
        { _id: '0021-service-material-issues' },
        { $setOnInsert: { version: 21, appliedAt: new Date(), description: 'Add indexed aquarium-service material issue history' } },
        { upsert: true }
      );
      process.stdout.write('Service material issue indexes verified and migration 0021 recorded. No business records were modified.\n');
    } catch {
      process.stderr.write('Service material migration failed. Review index and migration status; no business records were intentionally changed.\n');
      process.exitCode = 1;
    } finally {
      await client.close();
    }
  }
}
