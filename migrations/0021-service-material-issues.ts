import type { ClientSession, Db } from 'mongodb';

export async function ensureServiceMaterialIssueIndexes(database: Db) {
  const issues = database.collection('service_material_issues');
  await issues.createIndex({ id: 1 }, { unique: true, name: 'uq_service_material_issues_id' });
  await issues.createIndex({ jobId: 1, occurredAt: -1 }, { name: 'ix_service_material_issues_job_history' });
}

export async function recordServiceMaterialIssuesMigration(database: Db, session: ClientSession, now = new Date()) {
  await database.collection<{ _id: string; version: number; appliedAt: Date; description: string }>('schema_migrations').updateOne(
    { _id: '0021-service-material-issues' },
    { $setOnInsert: { version: 21, appliedAt: now, description: 'Add indexed aquarium-service material issue history' } },
    { upsert: true, session }
  );
}
