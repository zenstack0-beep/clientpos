import type { ClientSession, Db } from 'mongodb';

const defaultRegisters = [
  { id: 'aquarium-shop-counter-1', name: 'Shop counter 1', divisionId: 'aquarium-shop', locationId: 'aquarium-shop' },
  { id: 'aquarium-shop-counter-2', name: 'Shop counter 2', divisionId: 'aquarium-shop', locationId: 'aquarium-shop' },
  { id: 'aquarium-shop-counter-3', name: 'Shop counter 3', divisionId: 'aquarium-shop', locationId: 'aquarium-shop' },
  { id: 'fish-farm-counter-1', name: 'Farm office till', divisionId: 'fish-farm', locationId: 'fish-farm' },
  { id: 'aquarium-service-counter-1', name: 'Service desk till', divisionId: 'aquarium-service', locationId: 'aquarium-service' }
];

export async function ensureCashSessionIndexes(database: Db) {
  await database.collection('cash_registers').createIndex({ id: 1 }, { name: 'uq_cash_register_id', unique: true });
  await database.collection('cash_sessions').createIndex({ id: 1 }, { name: 'uq_cash_session_id', unique: true });
  await database.collection('cash_sessions').createIndex({ registerId: 1 }, { name: 'uq_cash_register_open_session', unique: true, partialFilterExpression: { status: 'open' } });
  await database.collection('cash_sessions').createIndex({ cashierUserId: 1 }, { name: 'uq_cashier_open_session', unique: true, partialFilterExpression: { status: 'open' } });
  await database.collection('cash_sessions').createIndex({ cashierUserId: 1, openedAt: -1 }, { name: 'ix_cash_sessions_cashier_time' });
  await database.collection('cash_entries').createIndex({ id: 1 }, { name: 'uq_cash_entry_id', unique: true });
  await database.collection('cash_entries').createIndex({ sessionId: 1, occurredAt: -1 }, { name: 'ix_cash_entries_session_time' });
}

export async function seedCashRegisters(database: Db) {
  for (const register of defaultRegisters) await database.collection('cash_registers').updateOne(
    { id: register.id },
    { $setOnInsert: { ...register, active: true, createdAt: new Date() } },
    { upsert: true }
  );
}

export async function recordCashSessionMigration(database: Db, session: ClientSession, now = new Date()) {
  for (const account of [
    { id: 'account-4100', code: '4100', name: 'Cash overages', type: 'income' },
    { id: 'account-6200', code: '6200', name: 'Cash shortages', type: 'expense' }
  ]) await database.collection('chart_of_accounts').updateOne(
    { id: account.id },
    { $setOnInsert: { ...account, active: true, system: true, createdAt: now, updatedAt: now } },
    { upsert: true, session }
  );
  await database.collection<{ _id: string; version: number; appliedAt: Date; description: string }>('schema_migrations').updateOne(
    { _id: '0014-cash-sessions' },
    { $setOnInsert: { version: 14, appliedAt: now, description: 'Add cash register and cashier session indexes' } },
    { upsert: true, session }
  );
}
