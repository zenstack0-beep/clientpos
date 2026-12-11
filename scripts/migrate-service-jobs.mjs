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
    const client = new MongoClient(uri, { appName: 'BlueWaterServiceJobsMigration', serverSelectionTimeoutMS: 7000 });
    try {
      await client.connect();
      const database = client.db(databaseName);
      await database.collection('service_jobs').createIndex({ id: 1 }, { unique: true, name: 'uq_service_jobs_id' });
      await database.collection('service_jobs').createIndex({ jobNumber: 1 }, { unique: true, name: 'uq_service_jobs_number' });
      await database.collection('service_jobs').createIndex({ divisionId: 1, scheduledAt: -1, status: 1 }, { name: 'ix_service_jobs_calendar' });
      await database.collection('service_jobs').createIndex({ divisionId: 1, assignedTechnicianId: 1, scheduledAt: -1, status: 1 }, { name: 'ix_service_jobs_technician_calendar' });
      await database.collection('service_job_events').createIndex({ id: 1 }, { unique: true, name: 'uq_service_job_events_id' });
      await database.collection('service_job_events').createIndex({ jobId: 1, occurredAt: -1 }, { name: 'ix_service_job_events_history' });
      await database.collection('service_job_events').createIndex({ divisionId: 1, assignedTechnicianId: 1, occurredAt: -1 }, { name: 'ix_service_job_events_technician_history' });
      await database.collection('service_job_events').createIndex({ divisionId: 1, revokedTechnicianId: 1, occurredAt: -1 }, { name: 'ix_service_job_events_revocation_history' });
      await database.collection('schema_migrations').updateOne(
        { _id: '0018-service-jobs' },
        { $setOnInsert: { version: 18, appliedAt: new Date(), description: 'Add aquarium-service job scheduling, status and immutable history indexes' } },
        { upsert: true }
      );
      process.stdout.write('Aquarium-service job indexes verified and migration 0018 recorded. No business records were modified.\n');
    } catch {
      process.stderr.write('Service-job migration failed. Review index and migration status; no business records were intentionally changed.\n');
      process.exitCode = 1;
    } finally {
      await client.close();
    }
  }
}
