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
    const client = new MongoClient(uri, { appName: 'BlueWaterCashSessionDeviceRecoveryMigration', serverSelectionTimeoutMS: 7000 });
    try {
      await client.connect();
      const database = client.db(databaseName);
      await database.collection('cash_session_events').createIndex({ sessionId: 1, occurredAt: -1 }, { name: 'ix_cash_session_events_session_time' });
      await database.collection('cash_sessions').createIndex({ closedAt: -1 }, { name: 'ix_cash_sessions_close_time' });
      await database.collection('schema_migrations').updateOne(
        { _id: '0016-cash-session-device-recovery' },
        { $setOnInsert: { version: 16, appliedAt: new Date(), description: 'Add append-only audit history for cash-session browser reassignment' } },
        { upsert: true }
      );
      process.stdout.write('Cash-session browser reassignment audit indexes verified and migration 0016 recorded. No business records were modified.\n');
    } catch {
      process.stderr.write('Cash-session browser recovery migration failed. Review index and migration status; no business records were intentionally changed.\n');
      process.exitCode = 1;
    } finally { await client.close(); }
  }
}
