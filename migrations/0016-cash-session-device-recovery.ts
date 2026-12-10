import type { ClientSession, Db } from 'mongodb';

export async function ensureCashSessionDeviceRecoveryIndexes(database: Db) {
  await database.collection('cash_session_events').createIndex({ sessionId: 1, occurredAt: -1 }, { name: 'ix_cash_session_events_session_time' });
  await database.collection('cash_sessions').createIndex({ closedAt: -1 }, { name: 'ix_cash_sessions_close_time' });
}

export async function recordCashSessionDeviceRecoveryMigration(database: Db, session: ClientSession, now = new Date()) {
  await database.collection<{ _id: string; version: number; appliedAt: Date; description: string }>('schema_migrations').updateOne(
    { _id: '0016-cash-session-device-recovery' },
    { $setOnInsert: { version: 16, appliedAt: now, description: 'Add append-only audit history for cash-session browser reassignment' } },
    { upsert: true, session }
  );
}
