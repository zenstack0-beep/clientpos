import type { ClientSession, Db } from 'mongodb';

export async function ensureInventoryAdjustmentIndexes(database: Db) {
  const adjustments = database.collection('inventory_adjustments');
  await adjustments.createIndex({ id: 1 }, { unique: true, name: 'uq_inventory_adjustments_id' });
  await adjustments.createIndex({ adjustmentNumber: 1 }, { unique: true, name: 'uq_inventory_adjustment_number' });
  await adjustments.createIndex({ occurredAt: -1, createdAt: -1 }, { name: 'ix_inventory_adjustment_history_global' });
}

export async function applyInventoryAdjustmentMigration(database: Db, session: ClientSession, now = new Date()) {
  await database.collection('chart_of_accounts').updateOne(
    { id: 'account-4200' },
    { $setOnInsert: { code: '4200', name: 'Inventory adjustment gain', type: 'income', active: true, system: true, createdAt: now, updatedAt: now } },
    { upsert: true, session }
  );
  await database.collection<{ _id: string; version: number; appliedAt: Date; description: string }>('schema_migrations').updateOne(
    { _id: '0007-inventory-adjustments' },
    { $setOnInsert: { version: 7, appliedAt: now, description: 'Add immutable inventory adjustments and adjustment gain account' } },
    { upsert: true, session }
  );
}
