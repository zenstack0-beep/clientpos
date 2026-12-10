import type { ClientSession, Db } from 'mongodb';

export async function ensureCatalogCategoryIndexes(database: Db) {
  const events = database.collection('catalog_config_events');
  await events.createIndex({ id: 1 }, { unique: true, name: 'uq_catalog_config_events_id' });
  await events.createIndex({ configId: 1, occurredAt: -1 }, { name: 'ix_catalog_config_events_history' });
}

export async function recordCatalogCategoriesMigration(database: Db, session: ClientSession, now = new Date()) {
  await database.collection<{ _id: string; version: number; appliedAt: Date; description: string }>('schema_migrations').updateOne(
    { _id: '0023-catalog-categories' },
    { $setOnInsert: { version: 23, appliedAt: now, description: 'Add catalog category change history indexes' } },
    { upsert: true, session }
  );
}
