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
    const client = new MongoClient(uri, { appName: 'BlueWaterAquariumCashSessionsMigration', serverSelectionTimeoutMS: 7000 });
    try {
      await client.connect();
      const database = client.db(databaseName);
      await database.collection('cash_registers').createIndex({ id: 1 }, { name: 'uq_cash_register_id', unique: true });
      await database.collection('cash_sessions').createIndex({ id: 1 }, { name: 'uq_cash_session_id', unique: true });
      await database.collection('cash_sessions').createIndex({ registerId: 1 }, { name: 'uq_cash_register_open_session', unique: true, partialFilterExpression: { status: 'open' } });
      await database.collection('cash_sessions').createIndex({ cashierUserId: 1 }, { name: 'uq_cashier_open_session', unique: true, partialFilterExpression: { status: 'open' } });
      await database.collection('cash_sessions').createIndex({ cashierUserId: 1, openedAt: -1 }, { name: 'ix_cash_sessions_cashier_time' });
      await database.collection('cash_entries').createIndex({ id: 1 }, { name: 'uq_cash_entry_id', unique: true });
      await database.collection('cash_entries').createIndex({ sessionId: 1, occurredAt: -1 }, { name: 'ix_cash_entries_session_time' });
      const now = new Date();
      for (const register of [
        { id: 'aquarium-shop-counter-1', name: 'Shop counter 1' },
        { id: 'aquarium-shop-counter-2', name: 'Shop counter 2' },
        { id: 'aquarium-shop-counter-3', name: 'Shop counter 3' },
        { id: 'fish-farm-counter-1', name: 'Farm office till', divisionId: 'fish-farm', locationId: 'fish-farm' },
        { id: 'aquarium-service-counter-1', name: 'Service desk till', divisionId: 'aquarium-service', locationId: 'aquarium-service' }
      ]) {
        await database.collection('cash_registers').updateOne(
          { id: register.id },
          { $setOnInsert: { ...register, divisionId: register.divisionId || 'aquarium-shop', locationId: register.locationId || 'aquarium-shop', active: true, createdAt: now } },
          { upsert: true }
        );
      }
      for (const account of [
        { id: 'account-4100', code: '4100', name: 'Cash overages', type: 'income' },
        { id: 'account-6200', code: '6200', name: 'Cash shortages', type: 'expense' }
      ]) {
        await database.collection('chart_of_accounts').updateOne(
          { id: account.id },
          { $setOnInsert: { ...account, active: true, system: true, createdAt: now, updatedAt: now } },
          { upsert: true }
        );
      }
      await database.collection('schema_migrations').updateOne(
        { _id: '0014-cash-sessions' },
        { $setOnInsert: { version: 14, appliedAt: now, description: 'Add cash register and cashier session indexes' } },
        { upsert: true }
      );
      process.stdout.write('Cash register indexes and default counters verified; migration 0014 recorded. Existing business records were not modified.\n');
    } catch {
      process.stderr.write('Cash register migration failed. Review database and index status; no business records were intentionally changed.\n');
      process.exitCode = 1;
    } finally { await client.close(); }
  }
}
