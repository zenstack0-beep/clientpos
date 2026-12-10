import type { ClientSession, Db } from 'mongodb';

export async function ensureFarmRecordIndexes(database: Db) {
  const batches = database.collection('fish_batches');
  const events = database.collection('farm_events');
  await batches.createIndex({ id: 1 }, { unique: true, name: 'uq_fish_batches_id' });
  await batches.createIndex({ batchCodeNormalized: 1 }, { unique: true, name: 'uq_fish_batches_code' });
  await batches.createIndex({ divisionId: 1, occurredAt: -1 }, { name: 'ix_fish_batches_history' });
  await events.createIndex({ id: 1 }, { unique: true, name: 'uq_farm_events_id' });
  await events.createIndex({ divisionId: 1, occurredAt: -1 }, { name: 'ix_farm_events_history' });
  await events.createIndex({ batchId: 1, occurredAt: -1 }, { name: 'ix_farm_events_batch_history' });
}

export async function recordFarmRecordsMigration(database: Db, session: ClientSession, now = new Date()) {
  await database.collection<{ _id: string; version: number; appliedAt: Date; description: string }>('schema_migrations').updateOne(
    { _id: '0008-farm-records' },
    { $setOnInsert: { version: 8, appliedAt: now, description: 'Add fish batch and immutable farm event indexes' } },
    { upsert: true, session }
  );
}
