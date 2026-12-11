import type { ClientSession, Db } from 'mongodb';

export async function ensureFarmInfrastructureIndexes(database: Db) {
  const tanks = database.collection('farm_tanks');
  const events = database.collection('farm_tank_events');
  await tanks.createIndex({ id: 1 }, { unique: true, name: 'uq_farm_tanks_id' });
  await tanks.createIndex({ divisionId: 1, nameNormalized: 1 }, { unique: true, name: 'uq_farm_tanks_division_name' });
  await tanks.createIndex({ divisionId: 1, status: 1, name: 1 }, { name: 'ix_farm_tanks_status_name' });
  await events.createIndex({ id: 1 }, { unique: true, name: 'uq_farm_tank_events_id' });
  await events.createIndex({ tankId: 1, occurredAt: -1 }, { name: 'ix_farm_tank_events_history' });
}

export async function recordFarmInfrastructureMigration(database: Db, session: ClientSession, now = new Date()) {
  await database.collection<{ _id: string; version: number; appliedAt: Date; description: string }>('schema_migrations').updateOne(
    { _id: '0017-farm-infrastructure' },
    { $setOnInsert: { version: 17, appliedAt: now, description: 'Add fish-farm tank registry and append-only tank history indexes' } },
    { upsert: true, session }
  );
}
