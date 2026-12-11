import type { ClientSession, Db } from 'mongodb';

export async function ensureServiceJobIndexes(database: Db) {
  const jobs = database.collection('service_jobs');
  const events = database.collection('service_job_events');
  await jobs.createIndex({ id: 1 }, { unique: true, name: 'uq_service_jobs_id' });
  await jobs.createIndex({ jobNumber: 1 }, { unique: true, name: 'uq_service_jobs_number' });
  await jobs.createIndex({ divisionId: 1, scheduledAt: -1, status: 1 }, { name: 'ix_service_jobs_calendar' });
  await jobs.createIndex({ divisionId: 1, assignedTechnicianId: 1, scheduledAt: -1, status: 1 }, { name: 'ix_service_jobs_technician_calendar' });
  await events.createIndex({ id: 1 }, { unique: true, name: 'uq_service_job_events_id' });
  await events.createIndex({ jobId: 1, occurredAt: -1 }, { name: 'ix_service_job_events_history' });
  await events.createIndex({ divisionId: 1, assignedTechnicianId: 1, occurredAt: -1 }, { name: 'ix_service_job_events_technician_history' });
  await events.createIndex({ divisionId: 1, revokedTechnicianId: 1, occurredAt: -1 }, { name: 'ix_service_job_events_revocation_history' });
}

export async function recordServiceJobsMigration(database: Db, session: ClientSession, now = new Date()) {
  await database.collection<{ _id: string; version: number; appliedAt: Date; description: string }>('schema_migrations').updateOne(
    { _id: '0018-service-jobs' },
    { $setOnInsert: { version: 18, appliedAt: now, description: 'Add aquarium-service job scheduling, status and immutable history indexes' } },
    { upsert: true, session }
  );
}
