import { describe, expect, it } from 'vitest';
import type { ClientSession, Db } from 'mongodb';
import { farmMortalitySchema, farmProductionSchema, farmTankCreateSchema, farmTankStatusSchema } from '@/lib/validation/farm';
import { recordFarmMortality, recordFarmProduction } from '@/modules/farm/batches';
import { recordFarmTank, recordFarmTankStatus } from '@/modules/farm/tanks';

type State = Record<'farm_tanks' | 'farm_tank_events' | 'fish_batches' | 'farm_events', Array<Record<string, unknown>>>;

function matches(row: Record<string, unknown>, filter: Record<string, unknown>) {
  return Object.entries(filter).every(([key, value]) => {
    if (value && typeof value === 'object' && '$gte' in value) return Number(row[key]) >= Number((value as { $gte: unknown }).$gte);
    return row[key] === value;
  });
}

function fakeDatabase(state: State) {
  return {
    collection(name: keyof State) {
      const rows = state[name];
      return {
        async findOne(filter: Record<string, unknown>) { return rows.find(row => matches(row, filter)) || null; },
        async insertOne(row: Record<string, unknown>) {
          if (rows.some(candidate => candidate.id === row.id)) throw Object.assign(new Error('duplicate key'), { code: 11000 });
          rows.push(row);
          return { insertedId: row.id };
        },
        async updateOne(filter: Record<string, unknown>, update: { $set?: Record<string, unknown>; $inc?: Record<string, number> }) {
          const row = rows.find(candidate => matches(candidate, filter));
          if (!row) return { matchedCount: 0 };
          Object.assign(row, update.$set || {});
          for (const [key, amount] of Object.entries(update.$inc || {})) row[key] = Number(row[key] || 0) + amount;
          return { matchedCount: 1 };
        }
      };
    }
  } as unknown as Db;
}

const owner = { id: 'owner-1', role: 'owner' };
const tankId = 'd7e7c21a-9f4a-4d94-8d8a-2c0c5aabbcc1';
const batchId = 'd7e7c21a-9f4a-4d94-8d8a-2c0c5aabbcc2';
const eventId = 'd7e7c21a-9f4a-4d94-8d8a-2c0c5aabbcc3';

function emptyState(): State {
  return { farm_tanks: [], farm_tank_events: [], fish_batches: [], farm_events: [] };
}

function tankDraft() {
  return farmTankCreateSchema.parse({ tankId, eventId, divisionId: 'fish-farm', name: 'North Tank', type: 'tank', capacityLitres: '450.50' });
}

describe('fish farm tank infrastructure', () => {
  it('validates positive physical volume and farm-only tank records', () => {
    const record = { tankId, eventId, divisionId: 'fish-farm', name: 'North Tank', type: 'tank', capacityLitres: '450.50' };
    expect(farmTankCreateSchema.safeParse(record).success).toBe(true);
    expect(farmTankCreateSchema.safeParse({ ...record, capacityLitres: '0' }).success).toBe(false);
    expect(farmTankCreateSchema.safeParse({ ...record, divisionId: 'aquarium-shop' }).success).toBe(false);
    expect(farmTankStatusSchema.safeParse({ tankId, eventId, divisionId: 'fish-farm', status: 'maintenance' }).success).toBe(true);
    expect(farmProductionSchema.safeParse({ batchId, divisionId: 'fish-farm', batchCode: 'BATCH-1', species: 'Guppy', tankId, quantity: '12' }).success).toBe(true);
    expect(farmMortalitySchema.safeParse({ eventId, divisionId: 'fish-farm', batchId, quantity: '1', reason: 'Disease' }).success).toBe(true);
  });

  it('creates a tank with an immutable event and makes replay idempotent', async () => {
    const state = emptyState();
    const database = fakeDatabase(state);
    const draft = tankDraft();
    expect(await recordFarmTank(database, {} as ClientSession, owner, draft)).toEqual({ tankId, duplicate: false });
    expect(await recordFarmTank(database, {} as ClientSession, owner, draft)).toEqual({ tankId, duplicate: true });
    expect(state.farm_tanks).toHaveLength(1);
    expect(state.farm_tanks[0]).toMatchObject({ currentFishCount: 0, status: 'active', nameNormalized: 'north tank' });
    expect(String(state.farm_tanks[0].capacityLitres)).toBe('450.50');
    expect(state.farm_tank_events).toHaveLength(1);
  });

  it('tracks assigned production and mortality counts on the tank with replay safety', async () => {
    const state = emptyState();
    const database = fakeDatabase(state);
    const tank = tankDraft();
    await recordFarmTank(database, {} as ClientSession, owner, tank);
    const production = farmProductionSchema.parse({ batchId, divisionId: 'fish-farm', batchCode: 'BATCH-1', species: 'Guppy', tankId, quantity: '12' });
    expect(await recordFarmProduction(database, {} as ClientSession, owner, production)).toEqual({ batchId, duplicate: false });
    expect(await recordFarmProduction(database, {} as ClientSession, owner, production)).toEqual({ batchId, duplicate: true });
    expect(state.farm_tanks[0].currentFishCount).toBe(12);
    expect(state.fish_batches[0]).toMatchObject({ tankId, tankLabel: 'North Tank', remainingQuantity: '12' });

    const mortality = farmMortalitySchema.parse({ eventId: 'd7e7c21a-9f4a-4d94-8d8a-2c0c5aabbcc4', divisionId: 'fish-farm', batchId, quantity: '3', reason: 'Disease' });
    expect(await recordFarmMortality(database, {} as ClientSession, owner, mortality)).toMatchObject({ eventId: mortality.eventId, remainingQuantity: '9', duplicate: false });
    expect(state.farm_tanks[0].currentFishCount).toBe(9);
    expect(state.fish_batches[0].remainingQuantity).toBe('9');
    await expect(recordFarmMortality(database, {} as ClientSession, owner, farmMortalitySchema.parse({ ...mortality, eventId: 'd7e7c21a-9f4a-4d94-8d8a-2c0c5aabbcc5', quantity: '10' }))).rejects.toThrow('FARM_INSUFFICIENT_BATCH_STOCK');
    expect(state.farm_tanks[0].currentFishCount).toBe(9);
  });

  it('records status changes and refuses to deactivate tanks containing tracked fish', async () => {
    const state = emptyState();
    const database = fakeDatabase(state);
    await recordFarmTank(database, {} as ClientSession, owner, tankDraft());
    state.farm_tanks[0].currentFishCount = 4;
    const request = farmTankStatusSchema.parse({ tankId, eventId: 'd7e7c21a-9f4a-4d94-8d8a-2c0c5aabbcc6', divisionId: 'fish-farm', status: 'inactive' });
    await expect(recordFarmTankStatus(database, {} as ClientSession, owner, request)).rejects.toThrow('FARM_TANK_HAS_FISH');
    state.farm_tanks[0].currentFishCount = 0;
    expect(await recordFarmTankStatus(database, {} as ClientSession, owner, request)).toMatchObject({ tankId, eventId: request.eventId, duplicate: false });
    expect(state.farm_tanks[0].status).toBe('inactive');
    expect(state.farm_tank_events).toHaveLength(2);
  });
});
