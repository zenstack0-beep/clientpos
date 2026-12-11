import type { ClientSession, Db } from 'mongodb';

export async function ensureServiceJobLocationIndexes(database: Db) {
  await database.collection('service_jobs').createIndex(
    { serviceLocationId: 1, scheduledAt: 1, status: 1 },
    { name: 'ix_service_jobs_location_schedule' }
  );
}

export async function recordServiceJobLocationsMigration(database: Db, session: ClientSession, now = new Date()) {
  await database.collection<{ _id: string; version: number; appliedAt: Date; description: string }>('schema_migrations').updateOne(
    { _id: '0020-service-job-locations' },
    { $setOnInsert: { version: 20, appliedAt: now, description: 'Link new service jobs to saved customer locations' } },
    { upsert: true, session }
  );
}
