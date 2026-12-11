import type { ClientSession, Db } from 'mongodb';

export async function ensureInventoryHistoryIndexes(database: Db) {
  await database.collection('inventory_movements').createIndex(
    { locationId: 1, occurredAt: -1, createdAt: -1 },
    { name: 'ix_inventory_location_history' }
  );
}

export async function recordInventoryHistoryMigration(database: Db, session: ClientSession, now = new Date()) {
  await database.collection<{ _id: string; version: number; appliedAt: Date; description: string }>('schema_migrations').updateOne(
    { _id: '0013-inventory-history' },
    { $setOnInsert: { version: 13, appliedAt: now, description: 'Index recent inventory movement history by permitted location' } },
    { upsert: true, session }
  );
}
