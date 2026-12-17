import { randomUUID } from 'node:crypto';
import { MongoClient, type Db } from 'mongodb';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { speciesKey, visitFishMovement, type VisitFishMovement } from '@/modules/service/visit-fish';
import { GET, POST, PUT } from '@/app/api/service/jobs/[jobId]/fish/route';

const auth = vi.hoisted(() => vi.fn());
vi.mock('@/lib/auth/current-user', () => ({ getAuthenticatedUser: auth }));
const uid = randomUUID, day = (date: number) => new Date(Date.UTC(2026, 11, date));
const jobParams = (jobId: string) => ({ params: Promise.resolve({ jobId }) });
const get = (jobId: string) => GET(new Request('https://example.test'), jobParams(jobId));
const post = (jobId: string, command: VisitFishMovement, origin = 'https://example.test') => POST(new Request(`https://example.test/api/service/jobs/${jobId}/fish`, {
  method: 'POST', headers: { origin }, body: JSON.stringify(command)
}), jobParams(jobId));

const placement = (batchId: string, quantity: number, expectedRevision = 0): VisitFishMovement => ({
  operationId: uid(), expectedRevision, placements: [{ batchId, quantity }], removals: []
});

beforeEach(() => auth.mockReset());

describe('fish movement boundaries', () => {
  it('normalizes Unicode, case and separators and validates whole-number quantities', () => {
    expect(speciesKey('　ＢＬＵＥ－green  Chromis ')).toBe(speciesKey('blue green chromis'));
    expect(visitFishMovement.safeParse(placement('example', 1.5)).success).toBe(false);
    expect(visitFishMovement.safeParse(placement('example', 0)).success).toBe(false);
    expect(visitFishMovement.safeParse({ ...placement('example', 1), placements: [] }).success).toBe(false);
  });

  it('rejects legacy writes, cross-origin requests and unauthorized roles', async () => {
    expect((await PUT()).status).toBe(405);
    expect((await post('example', placement('example', 1), 'https://foreign.test')).status).toBe(403);
    expect((await post('example', placement('example', 1))).status).toBe(401);
    auth.mockResolvedValue({ user: { id: 'cashier', role: 'cashier' } });
    expect((await post('example', placement('example', 1))).status).toBe(403);
    expect((await get('example')).status).toBe(403);
  });
});

// Deliberately hardcoded to a private, opt-in disposable replica-set instance.
describe.skipIf(process.env.BW_VISIT_FISH_LOCAL_QA !== '1')('atomic farm-to-service movement', () => {
  const client = new MongoClient('mongodb://127.0.0.1:29174/?replicaSet=bwfishqa', { serverSelectionTimeoutMS: 3000 });
  const owner = { id: uid(), name: 'QA Owner', role: 'owner' };
  const tech = { id: uid(), role: 'service_technician' };
  let database: Db;
  beforeAll(async () => { await client.connect(); });
  beforeEach(() => {
    database = client.db('bluewater_fish_qa_' + uid().replaceAll('-', ''));
    auth.mockResolvedValue({ user: owner, database });
  });
  afterAll(async () => { await client.close(); });

  async function site(c = uid()) {
    const id = uid();
    await database.collection('service_locations').insertOne({ id, active: true, customerId: c });
    return { serviceLocationId: id, customerId: c };
  }

  async function job(scope: { serviceLocationId?: string; customerId: string }, index: number, status = 'in_progress', species?: string) {
    const id = uid();
    await database.collection('service_jobs').insertOne({
      ...scope, id, jobNumber: id, divisionId: 'aquarium-service', assignedTechnicianId: tech.id, status, revision: 1, checklist: [], scheduledAt: day(index), createdAt: day(index),
      ...(species ? { visitFish: { revision: 1, entries: [{ species, quantity: 4 }] } } : {})
    });
    return id;
  }

  async function batch(species: string, remaining: number, count = remaining, tankStatus = 'active') {
    const id = uid(), tankId = uid();
    await database.collection('farm_tanks').insertOne({ id: tankId, divisionId: 'fish-farm', name: 'Fixture tank', status: tankStatus, currentFishCount: count, revision: 1 });
    await database.collection('fish_batches').insertOne({ id, divisionId: 'fish-farm', batchCode: id, species, tankId, status: 'active', remainingQuantity: String(remaining), revision: 1 });
    return { id, tankId };
  }

  const balance = (id: string, tankId: string) => Promise.all([
    database.collection('fish_batches').findOne({ id }), database.collection('farm_tanks').findOne({ id: tankId })
  ]).then(([batch, tank]) => ({ remaining: batch?.remainingQuantity, tankCount: tank?.currentFishCount, batchRevision: batch?.revision, tankRevision: tank?.revision }));

  it('lists Farm fish for a first assigned visit, but only posts after the visit starts', async () => {
    const newSite = await site();
    const first = await job(newSite, 10, 'assigned');
    const fish = await batch('Guppy', 8);
    const preview = await (await get(first)).json();
    expect(preview).toMatchObject({ previous: null, siteStock: [], canStartVisit: true, canEdit: false, farmBatches: [{id: fish.id, available: 8}] });
    expect((await post(first, placement(fish.id, 2))).status).toBe(409);
    expect(await balance(fish.id, fish.tankId)).toMatchObject({remaining:'8',tankCount:8});
    await database.collection('divisions').insertOne({id:'aquarium-service',active:true});
    expect((await post(first, {...placement(fish.id, 9), startVisit: true})).status).toBe(409);
    expect(await database.collection('service_jobs').findOne({id:first})).toMatchObject({status:'assigned',revision:1});
    expect(await database.collection('service_job_events').countDocuments({jobId:first})).toBe(0);
    expect(await balance(fish.id, fish.tankId)).toMatchObject({remaining:'8',tankCount:8});
    const save: VisitFishMovement = {...placement(fish.id, 2),startVisit:true};
    const response = await post(first, save);
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ canStartVisit:false, canEdit:true, jobInProgress:true, jobRevision:2,siteStock:[{quantity:2}] });
    expect(await (await post(first, save)).json()).toMatchObject({duplicate:true, siteStock:[{quantity:2}]});
    expect(await database.collection('service_job_events').countDocuments({jobId:first,status:'in_progress'})).toBe(1);
    expect(await balance(fish.id, fish.tankId)).toMatchObject({remaining:'6',tankCount:6});
  });

  it('shows authorized stock only, moves batch and tank stock once even when replayed concurrently, and removes without restocking', async () => {
    const branch = await site();
    const j = await job(branch, 10);
    const valid = await batch('Guppy', 8, 7);
    const inactive = await batch('Betta', 6, 6, 'maintenance');
    await database.collection('fish_batches').insertOne({ id: uid(), divisionId: 'fish-farm', status: 'active', batchCode: 'UNLINKED', species: 'Danio', remainingQuantity: '9' });
    auth.mockResolvedValue({ user: { id: uid(), role: 'service_technician' }, database });
    expect((await get(j)).status).toBe(404);
    expect((await post(j, placement(valid.id, 1))).status).toBe(404);
    auth.mockResolvedValue({ user: tech, database });
    const initial = await (await get(j)).json();
    expect(initial).toMatchObject({ canEdit: true, siteStock: [], farmBatches: [{ id: valid.id, available: 7 }] });
    expect((await post(j, placement(inactive.id, 2))).status).toBe(409);
    const input = placement(valid.id, 4);
    const [first, retry] = await Promise.all([post(j, input), post(j, input)]);
    expect(first.status, await first.clone().text()).toBe(200);
    expect(retry.status, await retry.clone().text()).toBe(200);
    expect((await Promise.all([first.json(), retry.json()])).filter(result => result.duplicate)).toHaveLength(1);
    expect(await balance(valid.id, valid.tankId)).toEqual({ remaining: '4', tankCount: 3, batchRevision: 2, tankRevision: 2 });
    const saved = await (await get(j)).json();
    expect(saved).toMatchObject({ entries: [{ species: 'Guppy', quantity: 4 }], siteStock: [{ sourceBatchCode: valid.id, quantity: 4 }], movements: [{ action: 'placed', quantity: 4 }] });
    const remove: VisitFishMovement = { operationId: uid(), expectedRevision: 1, placements: [], removals: [{ holdingId: saved.siteStock[0].id, quantity: 2, reason: 'Moved off-site by customer' }] };
    const removed = await (await post(j, remove)).json();
    expect(removed).toMatchObject({ revision: 2, entries: [{ species: 'Guppy', quantity: 4 }], siteStock: [{ quantity: 2 }] });
    expect(removed.movements).toContainEqual(expect.objectContaining({ action: 'removed', quantity: 2, reason: 'Moved off-site by customer', sourceBatchCode: valid.id }));
    expect(await balance(valid.id, valid.tankId)).toEqual({ remaining: '4', tankCount: 3, batchRevision: 2, tankRevision: 2 });
    expect(await database.collection('journal_entries').countDocuments()).toBe(0);
    const altSite = await site(branch.customerId);
    expect((await post(await job(altSite, 11), { ...remove, operationId: uid(), expectedRevision: 0 })).status).toBe(409);
  });

  it('uses the prior stocked visit only at that site and never turns legacy notes into stock', async () => {
    const branch = await site();
    const other = await site(branch.customerId);
    const prev = await job(branch, 3, 'completed', 'Blue-green Chromis');
    await job(branch, 4, 'completed');
    await job(other, 5, 'completed', 'Tetra');
    const j = await job(branch, 8);
    const repeat = await batch('ＢＬＵＥ green Chromis', 8);
    const allowed = await batch('Tetra', 5);
    expect(await (await get(j)).json()).toMatchObject({ previous: { jobNumber: prev, entries: [{ species: 'Blue-green Chromis', quantity: 4 }] }, siteStock: [] });
    expect((await post(j, placement(repeat.id, 1))).status).toBe(409);
    expect((await post(j, placement(allowed.id, 3))).status).toBe(200);
    expect((await post(prev, placement(allowed.id, 1, 1))).status).toBe(409);
    expect((await post(await job({ customerId: branch.customerId }, 8), placement(allowed.id, 1))).status).toBe(409);
    expect((await get(prev)).status).toBe(200);
  });

  it('records site deaths, a partial replacement and a same-species customer top-up exactly once', async () => {
    const branch = await site();
    const original = await job(branch, 3);
    const originalBatch = await batch('Guppy', 10);
    const initial = await post(original, placement(originalBatch.id, 5));
    expect(initial.status, await initial.clone().text()).toBe(200);
    const holdingId = (await initial.json()).siteStock[0].id as string;
    await database.collection('service_jobs').updateOne({ id: original }, { $set: { status: 'completed' } });
    const current = await job(branch, 6);
    expect((await post(current, placement(originalBatch.id, 1))).status).toBe(409);

    const missingNote = placement(originalBatch.id, 1);
    missingNote.placements[0].purpose = 'replacement';
    expect((await post(current, missingNote)).status).toBe(400);
    const partial: VisitFishMovement = {
      operationId: uid(), expectedRevision: 0,
      removals: [{ holdingId, quantity: 2, kind: 'mortality', reason: 'Two deaths confirmed at site' }],
      placements: [{ batchId: originalBatch.id, quantity: 1, purpose: 'replacement', note: 'Replace one of the two fish' }]
    };
    const replacement = await post(current, partial);
    expect(replacement.status, await replacement.clone().text()).toBe(200);
    const replaced = await replacement.json();
    expect(replaced.siteStock).toMatchObject([{ quantity: 4 }]);
    expect(replaced.movements).toEqual(expect.arrayContaining([
      expect.objectContaining({ action: 'removed', kind: 'mortality', quantity: 2, reason: 'Two deaths confirmed at site' }),
      expect.objectContaining({ action: 'placed', purpose: 'replacement', quantity: 1, note: 'Replace one of the two fish' })
    ]));
    expect(await (await post(current, partial)).json()).toMatchObject({ duplicate: true, siteStock: [{ quantity: 4 }] });

    const secondBatch = await batch('Guppy', 5);
    const added = placement(secondBatch.id, 2, 1);
    Object.assign(added.placements[0], { purpose: 'customer_request', note: 'Customer requested two additional Guppies' });
    const extra = await post(current, added);
    expect(extra.status, await extra.clone().text()).toBe(200);
    const final = await extra.json();
    expect(final.entries).toMatchObject([{ species: 'Guppy', quantity: 3 }]);
    expect(final.siteStock.reduce((total: number, row: { quantity: number }) => total + row.quantity, 0)).toBe(6);
    expect(final.movements).toContainEqual(expect.objectContaining({ action: 'placed', purpose: 'customer_request', quantity: 2, note: 'Customer requested two additional Guppies' }));
    expect(await balance(originalBatch.id, originalBatch.tankId)).toEqual({ remaining: '4', tankCount: 4, batchRevision: 3, tankRevision: 3 });
    expect(await balance(secondBatch.id, secondBatch.tankId)).toEqual({ remaining: '3', tankCount: 3, batchRevision: 2, tankRevision: 2 });
    expect(await database.collection('farm_events').countDocuments({ type: 'mortality' })).toBe(0);
    expect(await database.collection('journal_entries').countDocuments()).toBe(0);
  });

  it('serializes different sites competing for one tank and rolls back a partially attempted operation', async () => {
    const [branch, other] = await Promise.all([site(), site()]);
    const [j1, j2] = await Promise.all([job(branch, 6), job(other, 6)]);
    const valid = await batch('Platy', 5);
    const depleted = await batch('Betta', 1);
    const multi = placement(valid.id, 3);
    multi.placements.push({ batchId: depleted.id, quantity: 2 });
    expect((await post(j1, multi)).status).toBe(409);
    expect(await balance(valid.id, valid.tankId)).toEqual({ remaining: '5', tankCount: 5, batchRevision: 1, tankRevision: 1 });
    expect(await database.collection('service_site_fish_movements').countDocuments()).toBe(0);
    const outcomes = await Promise.all([post(j1, placement(valid.id, 4)), post(j2, placement(valid.id, 4))]);
    expect(outcomes.map(response => response.status).sort()).toEqual([200, 409]);
    expect(await balance(valid.id, valid.tankId)).toEqual({ remaining: '1', tankCount: 1, batchRevision: 2, tankRevision: 2 });
    expect(await database.collection('service_site_fish_movements').countDocuments()).toBe(1);
  });

  it('prevents two concurrent adjoining visits at one site from stocking the same species', async () => {
    const branch = await site();
    const [j1, j2] = await Promise.all([job(branch, 6), job(branch, 7)]);
    const [b1, b2] = await Promise.all([batch('Molly', 5), batch('ＭＯＬＬＹ', 5)]);
    const outcomes = await Promise.all([post(j1, placement(b1.id, 1)), post(j2, placement(b2.id, 1))]);
    expect(outcomes.map(response => response.status).sort()).toEqual([200, 409]);
    expect(await database.collection('service_site_fish_movements').countDocuments()).toBe(1);
  });
});
