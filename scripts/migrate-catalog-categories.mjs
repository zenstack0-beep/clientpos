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
    const client = new MongoClient(uri, { appName: 'BlueWaterCatalogCategoriesMigration', serverSelectionTimeoutMS: 7000 });
    try {
      await client.connect();
      const database = client.db(databaseName);
      const events = database.collection('catalog_config_events');
      await events.createIndex({ id: 1 }, { unique: true, name: 'uq_catalog_config_events_id' });
      await events.createIndex({ configId: 1, occurredAt: -1 }, { name: 'ix_catalog_config_events_history' });
      await database.collection('schema_migrations').updateOne(
        { _id: '0023-catalog-categories' },
        { $setOnInsert: { version: 23, appliedAt: new Date(), description: 'Add catalog category change history indexes' } },
        { upsert: true }
      );
      process.stdout.write('Catalog category history indexes verified and migration 0023 recorded. No business records were modified.\n');
    } catch {
      process.stderr.write('Catalog category migration failed. Review index and migration status; no business records were intentionally changed.\n');
      process.exitCode = 1;
    } finally {
      await client.close();
    }
  }
}
