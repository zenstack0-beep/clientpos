import { MongoClient } from 'mongodb';

if (!process.argv.includes('--backup-verified')) {
  process.stderr.write('Stop: verify a restorable backup, then rerun with --backup-verified. No database was changed.\n');
  process.exitCode = 2;
} else {
  const uri = process.env.MONGODB_URI;
  const databaseName = process.env.MONGODB_DATABASE;
  if (!uri || !databaseName || /(retailpro|pos360|thesmartpos)/i.test(databaseName)) {
    process.stderr.write('A dedicated Blue Water database configuration is required. No database was changed.\n');
    process.exitCode = 2;
  } else {
    const client = new MongoClient(uri, { appName: 'BlueWaterCatalogImportsMigration', serverSelectionTimeoutMS: 7000 });
    try {
      await client.connect();
      const database = client.db(databaseName);
      const imports = database.collection('catalog_import_batches');
      await imports.createIndex({ createdAt: -1 }, { name: 'ix_catalog_import_batches_created' });
      await imports.createIndex({ createdByUserId: 1, createdAt: -1 }, { name: 'ix_catalog_import_batches_actor_created' });
      await database.collection('schema_migrations').updateOne(
        { _id: '0024-catalog-imports' },
        { $setOnInsert: { version: 24, appliedAt: new Date(), description: 'Add catalog import audit history indexes' } },
        { upsert: true }
      );
      process.stdout.write('Catalog import history indexes verified and migration 0024 recorded. No product records were changed.\n');
    } catch {
      process.stderr.write('Catalog import migration failed. Review index and migration status; no product records were intentionally changed.\n');
      process.exitCode = 1;
    } finally {
      await client.close();
    }
  }
}
