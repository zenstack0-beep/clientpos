import { randomUUID } from 'node:crypto';
import { Decimal128, MongoClient } from 'mongodb';
import { expect, it } from 'vitest';
import { expectedCash, recordCashEntry } from '@/modules/accounting/cash-sessions';

it.runIf(Boolean(process.env.BW_DRAWER_MOVEMENT_TEST_MONGO_PORT))('blocks drawer overdrafts and serializes concurrent withdrawals', async () => {
  const port = Number(process.env.BW_DRAWER_MOVEMENT_TEST_MONGO_PORT);
  const client = new MongoClient(`mongodb://127.0.0.1:${port}/?directConnection=true`, { serverSelectionTimeoutMS: 4000 });
  await client.connect();
  const db = client.db('qa_drawer_' + randomUUID().replaceAll('-', ''));
  const d = Decimal128.fromString, id = randomUUID(), userId = randomUUID(), deviceId = randomUUID();
  const actor = { id: userId, name: 'QA Cashier', role: 'cashier', deviceId };
  const original = {
    id, cashierUserId: userId, deviceId, divisionId: 'aquarium-shop', locationId: 'aquarium-shop', registerId: 'qa-counter',
    status: 'open', openingCash: d('10.00'), cashSales: d('0'), cashIn: d('0'), cashOut: d('0'), cashExpenses: d('0')
  };
  const drawers = db.collection<typeof original>('cash_sessions');
  const available = async () => expectedCash((await drawers.findOne({ id }))!);
  const submit = async (kind: 'cash_out' | 'expense' | 'cash_in', amount: string, eventId = randomUUID()) => {
    const session = client.startSession();
    try {
      return await session.withTransaction(() => recordCashEntry(db, session, actor, { eventId, sessionId: id, kind, amount, note: 'QA test movement' }));
    } finally { await session.endSession(); }
  };
  try {
    await drawers.insertOne(original);
    await db.collection('chart_of_accounts').insertMany(['1000', '1010', '6000'].map(code => ({ id: 'account-' + code, active: true })));
    for (const kind of ['cash_out', 'expense'] as const) {
      await expect(submit(kind, '15.00')).rejects.toThrow('CASH_ENTRY_DRAWER_INSUFFICIENT');
    }
    expect(await db.collection('cash_entries').countDocuments()).toBe(0);
    expect(await db.collection('journal_entries').countDocuments()).toBe(0);
    expect(await available()).toBe('10.00');
    await expect(submit('cash_in', '2.00')).resolves.toMatchObject({ duplicate: false });
    const eventA = randomUUID(), eventB = randomUUID();
    const results = await Promise.allSettled([submit('cash_out', '7.00', eventA), submit('expense', '7.00', eventB)]);
    expect(results.filter(result => result.status === 'fulfilled')).toHaveLength(1);
    const failed = results.find(result => result.status === 'rejected');
    expect(failed?.status === 'rejected' && failed.reason.message).toBe('CASH_ENTRY_DRAWER_INSUFFICIENT');
    const won = results[0].status === 'fulfilled' ? await submit('cash_out', '7.00', eventA) : await submit('expense', '7.00', eventB);
    expect(won?.duplicate).toBe(true);
    expect(await available()).toBe('5.00');
    expect(await db.collection('cash_entries').countDocuments()).toBe(2);
    expect(await db.collection('journal_entries').countDocuments()).toBe(2);
  } finally { await db.dropDatabase(); await client.close(); }
}, 30_000);
