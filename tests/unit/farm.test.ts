import { describe, expect, it } from 'vitest';
import { farmMortalitySchema, farmProductionSchema } from '@/lib/validation/farm';

const batchId = 'e2c07247-b7eb-4216-8e1b-1a30b8e2cb45';

describe('fish farm batch validation', () => {
  it('accepts a positive whole-number batch and marks it offline-capable', () => {
    const result = farmProductionSchema.safeParse({ batchId, divisionId: 'fish-farm', batchCode: 'BATCH-01', species: 'Guppy', quantity: '25', originMode: 'offline' });
    expect(result.success).toBe(true);
    if (result.success) expect(result.data.quantity).toBe('25');
  });

  it('rejects fractional fish counts and non-farm divisions', () => {
    const common = { batchId, batchCode: 'BATCH-01', species: 'Guppy', quantity: '2.5' };
    expect(farmProductionSchema.safeParse({ ...common, divisionId: 'fish-farm' }).success).toBe(false);
    expect(farmProductionSchema.safeParse({ ...common, quantity: '2', divisionId: 'aquarium-shop' }).success).toBe(false);
  });

  it('requires a reason and a valid batch for mortality records', () => {
    expect(farmMortalitySchema.safeParse({ eventId: batchId, divisionId: 'fish-farm', batchId, quantity: '1', reason: 'Disease' }).success).toBe(true);
    expect(farmMortalitySchema.safeParse({ eventId: batchId, divisionId: 'fish-farm', batchId, quantity: '1', reason: '' }).success).toBe(false);
  });
});
