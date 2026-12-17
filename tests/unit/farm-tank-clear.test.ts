import { randomUUID } from 'node:crypto';
import { MongoClient } from 'mongodb';
import { expect, it, vi } from 'vitest';
import { recordFarmProduction } from '@/modules/farm/batches';
import { farmProductionSchema } from '@/lib/validation/farm';
import { canClearFarmTank, sameTankBatches, tankClearSchema } from '@/modules/farm/clear-tank';
import { POST } from '@/app/api/farm/tanks/[tankId]/clear/route';

const auth = vi.hoisted(() => vi.fn());
vi.mock('@/lib/auth/current-user', () => ({ getAuthenticatedUser: auth }));

it('allows only owner/manager and detects stale identity, quantity and incomplete counts', () => {
  expect(['owner', 'manager', 'farm_operator', 'cashier'].map(canClearFarmTank)).toEqual([true, true, false, false]);
  const a = { id: randomUUID(), remainingQuantity: '5' }, b = { id: randomUUID(), remainingQuantity: '7' };
  expect(sameTankBatches([a,b], [b,a], 12)).toBe(true);
  expect(sameTankBatches([a,b], [a,a], 10)).toBe(false);
  expect(sameTankBatches([a], [a], 12)).toBe(false);
  expect(sameTankBatches([a], [{ ...a, remainingQuantity: '4' }], 4)).toBe(false);
  expect(tankClearSchema.safeParse({ eventId: randomUUID(), expectedBatches: [a], reason: '  ' }).success).toBe(false);
});

const uri = process.env.TEST_TANK_CLEAR_MONGO_URI;
it.skipIf(!uri)('clears and restocks only the selected occupied tank of 20; preserves audit and rejects stale requests', async () => {
  if (!uri?.startsWith('mongodb://127.0.0.1:')) throw new Error('This test requires disposable loopback MongoDB.');
  const client = new MongoClient(uri);
  const database = client.db('tank_clear_qa_' + randomUUID().replaceAll('-', ''));
  const ids = Array.from({ length: 20 }, () => ({ tankId: randomUUID(), id: randomUUID(), remainingQuantity: '5' }));
  const [first, second] = ids;
  const actor = { id: 'qa-owner', role: 'owner' };
  const draft = { eventId: randomUUID(), expectedBatches: [{ id: first.id, remainingQuantity: '5' }], reason: 'Transferred to an external holding facility' };
  const send = (data = draft, origin = 'https://qa.example') => POST(new Request('https://qa.example/api/farm/tanks/' + first.tankId + '/clear', {
    method: 'POST', headers: { origin }, body: JSON.stringify(data),
  }), { params: Promise.resolve({ tankId: first.tankId }) });
  const session = client.startSession();
  try {
    await database.collection('farm_tanks').insertMany(ids.map(row => ({ id: row.tankId, name: 'Tank ' + row.tankId, status: 'active', divisionId: 'fish-farm', currentFishCount: 5 })));
    await database.collection('fish_batches').insertMany(ids.map(row => ({ ...row, batchCode: row.id, divisionId: 'fish-farm', status: 'active' })));
    await database.collection('farm_tank_events').createIndex({ id: 1 }, { unique: true });
    await database.collection('farm_events').createIndex({ id: 1 }, { unique: true });
    auth.mockResolvedValue({ user: { ...actor, role: 'farm_operator' }, database });
    expect((await send()).status).toBe(403);
    auth.mockResolvedValue({ user: actor, database });
    expect((await send(draft, 'https://elsewhere.example')).status).toBe(403);
    expect((await send({ ...draft, expectedBatches: [{ id: second.id, remainingQuantity: '5' }] })).status).toBe(409);
    expect(await database.collection('farm_tank_events').countDocuments()).toBe(0);

    expect(await (await send()).json()).toEqual({ duplicate: false });
    expect(await database.collection('farm_tanks').countDocuments({ currentFishCount: 5 })).toBe(19);
    expect(await database.collection('farm_tanks').countDocuments({ id: first.tankId, currentFishCount: 0, status: 'active' })).toBe(1);
    expect(await database.collection('fish_batches').findOne({ id: first.id })).toMatchObject({ remainingQuantity: '0', status: 'depleted', removalEventId: draft.eventId });
    expect(await database.collection('farm_tank_events').findOne({ id: draft.eventId })).toMatchObject({ type: 'tank.cleared', tankId: first.tankId, reason: draft.reason, quantity: 5 });
    expect(await database.collection('farm_events').countDocuments()).toBe(0);

    await session.withTransaction(() => recordFarmProduction(database, session, actor, farmProductionSchema.parse({
      batchId: randomUUID(), divisionId: 'fish-farm', batchCode: 'QA New Fry', species: 'Guppy', quantity: '12', tankId: first.tankId,
    })));
    expect(await (await send()).json()).toEqual({ duplicate: true });
    expect((await send({ ...draft, eventId: randomUUID() })).status).toBe(409);
    expect(await database.collection('farm_tanks').findOne({ id: first.tankId })).toMatchObject({ currentFishCount: 12 });
    expect(await database.collection('farm_tank_events').countDocuments()).toBe(1);
    expect((await database.listCollections().toArray()).map(row => row.name).sort()).toEqual(['farm_events','farm_tank_events','farm_tanks','fish_batches']);
  } finally { await session.endSession(); await database.dropDatabase(); await client.close(); }
});
