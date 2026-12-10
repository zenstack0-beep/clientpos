import type { ClientSession, Db } from 'mongodb';

const paymentAccounts = [
  { id: 'account-1010', code: '1010', name: 'Bank accounts', type: 'asset', active: true, system: true },
  { id: 'account-1020', code: '1020', name: 'Card payment clearing', type: 'asset', active: true, system: true }
];

/** Add payment clearing accounts without replacing any existing chart rows. */
export async function applyPaymentAccountsMigration(database: Db, session: ClientSession, now = new Date()) {
  const accounts = database.collection('chart_of_accounts');
  for (const account of paymentAccounts) {
    await accounts.updateOne({ id: account.id }, { $setOnInsert: { ...account, createdAt: now, updatedAt: now } }, { upsert: true, session });
  }
  await database.collection<{ _id: string; version: number; appliedAt: Date; description: string }>('schema_migrations').updateOne(
    { _id: '0002-payment-accounts' },
    { $setOnInsert: { version: 2, appliedAt: now, description: 'Add bank and card clearing accounts for recorded payments' } },
    { upsert: true, session }
  );
}
