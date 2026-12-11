import type { ClientSession, Db } from 'mongodb';

export async function ensureCatalogImportIndexes(database: Db) {
  const imports = database.collection('catalog_import_batches');
  await imports.createIndex({ createdAt: -1 }, { name: 'ix_catalog_import_batches_created' });
  await imports.createIndex({ createdByUserId: 1, createdAt: -1 }, { name: 'ix_catalog_import_batches_actor_created' });
}

export async function recordCatalogImportsMigration(database: Db, session: ClientSession, now = new Date()) {
  await database.collection<{ _id: string; version: number; appliedAt: Date; description: string }>('schema_migrations').updateOne(
    { _id: '0024-catalog-imports' },
    { $setOnInsert: { version: 24, appliedAt: now, description: 'Add catalog import audit history indexes' } },
    { upsert: true, session }
  );
}
