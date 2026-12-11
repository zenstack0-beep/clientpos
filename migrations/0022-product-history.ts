import type { ClientSession, Db } from 'mongodb';

export async function ensureProductHistoryIndexes(database: Db) {
  const history = database.collection('product_price_history');
  const events = database.collection('product_events');
  await history.createIndex({ id: 1 }, { unique: true, name: 'uq_product_price_history_id' });
  await history.createIndex({ productId: 1, occurredAt: -1 }, { name: 'ix_product_price_history_product' });
  await events.createIndex({ id: 1 }, { unique: true, name: 'uq_product_events_id' });
  await events.createIndex({ productId: 1, occurredAt: -1 }, { name: 'ix_product_events_history' });
}

export async function recordProductHistoryMigration(database: Db, session: ClientSession, now = new Date()) {
  await database.collection<{ _id: string; version: number; appliedAt: Date; description: string }>('schema_migrations').updateOne(
    { _id: '0022-product-history' },
    { $setOnInsert: { version: 22, appliedAt: now, description: 'Add product metadata audit and price history indexes' } },
    { upsert: true, session }
  );
}
