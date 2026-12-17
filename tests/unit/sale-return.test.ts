import { describe, expect, it } from 'vitest';
import { saleReturnSchema } from '@/lib/validation/sale-return';
import { calculateReturnAmounts } from '@/modules/shop/return-math';

describe('sale return validation and amounts', () => {
  it('requires distinct invoice line indexes and a valid refund method', () => {
    const base = { returnId: 'e2c07247-b7eb-4216-8e1b-1a30b8e2cb45', saleId: '9d3b1c51-a64c-4cd1-bfb6-ec96e3cf91c9', divisionId: 'aquarium-shop', lines: [{ lineIndex: 0, quantity: '1' }], reason: 'Wrong item' };
    expect(saleReturnSchema.safeParse({ ...base, cashSessionId: '7d2a11fd-9094-40bf-8a6f-e99dba351bb6', refundMethod: 'cash' }).success).toBe(true);
    expect(saleReturnSchema.safeParse({ ...base, refundMethod: 'cash' }).success).toBe(false);
    expect(saleReturnSchema.safeParse({ ...base, refundMethod: 'cheque', originMode: 'offline' }).success).toBe(true);
    expect(saleReturnSchema.safeParse({ ...base, refundMethod: 'cheque', divisionId: 'aquarium-service' }).success).toBe(false);
    expect(saleReturnSchema.safeParse({ ...base, refundMethod: 'cheque', cashSessionId: base.saleId }).success).toBe(false);
    expect(saleReturnSchema.safeParse({ ...base, cashSessionId: '7d2a11fd-9094-40bf-8a6f-e99dba351bb6', refundMethod: 'bank_transfer' }).success).toBe(false);
    expect(saleReturnSchema.safeParse({ ...base, refundMethod: 'crypto' }).success).toBe(false);
    expect(saleReturnSchema.safeParse({ ...base, cashSessionId: '7d2a11fd-9094-40bf-8a6f-e99dba351bb6', lines: [{ lineIndex: 0, quantity: '1' }, { lineIndex: 0, quantity: '1' }], refundMethod: 'cash' }).success).toBe(false);
  });

  it('allocates rounding residue to the final partial return at original sale amounts and cost', () => {
    const first = calculateReturnAmounts({ soldQuantity: '3', requestedQuantity: '1', alreadyReturnedQuantity: '0', soldNetAmount: '10.00', alreadyReturnedNetAmount: '0.00', soldCostAmount: '1.00', alreadyReturnedCostAmount: '0.00', historicalUnitCost: '0.33333333' });
    const second = calculateReturnAmounts({ soldQuantity: '3', requestedQuantity: '1', alreadyReturnedQuantity: '1', soldNetAmount: '10.00', alreadyReturnedNetAmount: first.netAmount.toFixed(2), soldCostAmount: '1.00', alreadyReturnedCostAmount: first.costAmount.toFixed(2), historicalUnitCost: '0.33333333' });
    const final = calculateReturnAmounts({ soldQuantity: '3', requestedQuantity: '1', alreadyReturnedQuantity: '2', soldNetAmount: '10.00', alreadyReturnedNetAmount: first.netAmount.plus(second.netAmount).toFixed(2), soldCostAmount: '1.00', alreadyReturnedCostAmount: first.costAmount.plus(second.costAmount).toFixed(2), historicalUnitCost: '0.33333333' });
    expect([first.netAmount.toFixed(2), second.netAmount.toFixed(2), final.netAmount.toFixed(2)]).toEqual(['3.33', '3.33', '3.34']);
    expect(first.costAmount.plus(second.costAmount).plus(final.costAmount).toFixed(2)).toBe('1.00');
  });

  it('never restores more cost than was charged when small partial returns round up', () => {
    const base = { soldQuantity: '4', requestedQuantity: '1', soldNetAmount: '40.00', soldCostAmount: '0.02', historicalUnitCost: '0.00500000' };
    let previous = '0.00';
    const costs = [0, 1, 2, 3].map(i => {
      const result = calculateReturnAmounts({ ...base, alreadyReturnedQuantity: String(i), alreadyReturnedNetAmount: (i * 10).toFixed(2), alreadyReturnedCostAmount: previous });
      previous = result.costAmount.plus(previous).toFixed(2);
      return result.costAmount.toFixed(2);
    });
    expect(costs).toEqual(['0.01', '0.01', '0.00', '0.00']);
    expect(previous).toBe('0.02');
  });

  it('rejects return quantities beyond the unsold remainder', () => {
    expect(() => calculateReturnAmounts({ soldQuantity: '2', requestedQuantity: '1', alreadyReturnedQuantity: '1.5', soldNetAmount: '20.00', alreadyReturnedNetAmount: '15.00', soldCostAmount: '10.00', alreadyReturnedCostAmount: '7.50', historicalUnitCost: '5.00' })).toThrow('RETURN_QUANTITY_EXCEEDS_SOLD');
  });
});
