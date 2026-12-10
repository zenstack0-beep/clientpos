import { describe, expect, it } from 'vitest';
import { validateBalancedEntry } from '../../modules/accounting/journal';
import { decimal128Amount } from '../../modules/accounting/ledger';
import { issueAtAverageCost, receiveAtWeightedAverage } from '../../modules/costing/weighted-average';

describe('decimal-safe financial services', () => {
  it('recalculates moving weighted average without binary floating point drift', () => {
    const result = receiveAtWeightedAverage({ quantity: '3.000', averageUnitCost: '10.00000000' }, { quantity: '1.000', unitCost: '10.01' });
    expect(result).toEqual({ quantity: '4.000', averageUnitCost: '10.00250000' });
  });

  it('values an issue at average cost and blocks negative stock', () => {
    const result = issueAtAverageCost({ quantity: '1.250', averageUnitCost: '8.40' }, '0.250');
    expect(result).toEqual({ remaining: { quantity: '1.000', averageUnitCost: '8.40000000' }, costOfIssue: '2.10' });
    expect(() => issueAtAverageCost({ quantity: '1.000', averageUnitCost: '8.40' }, '1.001')).toThrow(/Insufficient/);
  });

  it('accepts balanced entries and rejects a ledger imbalance', () => {
    expect(validateBalancedEntry([{ accountId: 'cash', debit: '100.00', credit: '0' }, { accountId: 'sales', debit: '0', credit: '100.00' }])).toHaveLength(2);
    expect(() => validateBalancedEntry([{ accountId: 'cash', debit: '100', credit: '0' }, { accountId: 'sales', debit: '0', credit: '99' }])).toThrow(/equal/);
  });

  it('stores currency values as BSON Decimal128 without binary conversion', () => {
    expect(decimal128Amount('12.30').toString()).toBe('12.30');
    expect(() => decimal128Amount('12.345')).toThrow(/two decimal/);
  });
});
