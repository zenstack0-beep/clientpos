import type { ClientSession, Db } from 'mongodb';

export async function ensureInventoryTransferIndexes(database: Db) {
  const transfers = database.collection('inventory_transfers');
  await transfers.createIndex({ id: 1 }, { unique: true, name: 'uq_inventory_transfers_id' });
  await transfers.createIndex({ transferNumber: 1 }, { unique: true, name: 'uq_inventory_transfer_number' });
  await transfers.createIndex({ occurredAt: -1, createdAt: -1 }, { name: 'ix_inventory_transfer_history_global' });
  await transfers.createIndex({ divisionId: 1, occurredAt: -1, createdAt: -1 }, { name: 'ix_inventory_transfer_history' });
}

export async function recordInventoryTransferMigration(database: Db, session: ClientSession, now = new Date()) {
  await database.collection<{ _id: string; version: number; appliedAt: Date; description: string }>('schema_migrations').updateOne(
    { _id: '0006-inventory-transfers' },
    { $setOnInsert: { version: 6, appliedAt: now, description: 'Add inventory transfer history indexes' } },
    { upsert: true, session }
  );
}
