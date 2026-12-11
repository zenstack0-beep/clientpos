import { describe, expect, it } from 'vitest';
import { availablePurchaseRefundTenders } from '@/modules/purchasing/refund-method';
import { purchaseReturnSchema } from '@/lib/validation/purchase-return';
import { calculateInventoryReturnCost, calculatePurchaseReturnValue } from '@/modules/purchasing/return-math';

describe('purchase return validation and amount allocation', () => {
  const base = {
    returnId: 'e2c07247-b7eb-4216-8e1b-1a30b8e2cb45',
    purchaseId: '9d3b1c51-a64c-4cd1-bfb6-ec96e3cf91c9',
    divisionId: 'aquarium-shop',
    cashSessionId: 'f3820f95-0c7b-4c1b-9247-b5dd11bd6e98',
    lines: [{ lineIndex: 0, quantity: '1' }],
    refundMethod: 'cash',
    reason: 'Damaged item'
  };

  it('accepts supported refund methods and rejects duplicate source lines', () => {
    expect(purchaseReturnSchema.safeParse(base).success).toBe(true);
    expect(purchaseReturnSchema.safeParse({ ...base, cashSessionId: undefined }).success).toBe(false);
    expect(purchaseReturnSchema.safeParse({ ...base, refundMethod: 'supplier_advance' }).success).toBe(false);
    expect(purchaseReturnSchema.safeParse({ ...base, refundMethod: 'supplier_credit', cashSessionId: undefined }).success).toBe(true);
    expect(purchaseReturnSchema.safeParse({ ...base, lines: [{ lineIndex: 0, quantity: '1' }, { lineIndex: 0, quantity: '1' }] }).success).toBe(false);
  });

  it('ignores exhausted and zero-value tenders when choosing the purchase-return payment method', () => {
    expect(availablePurchaseRefundTenders([{ method: 'cash', available: '0.00' }])).toEqual([]);
    expect(availablePurchaseRefundTenders([{ method: 'cash', available: '0.00' }, { method: 'bank_transfer', available: '500.00' }]))
      .toEqual([{ method: 'bank_transfer', available: '500.00' }]);
  });

  it('allocates rounding residue to the last partial return at the received landed cost', () => {
    const first = calculatePurchaseReturnValue({ receivedQuantity: '3', requestedQuantity: '1', previouslyReturnedQuantity: '0', receivedCost: '10.00', previouslyReturnedCost: '0.00' });
    const second = calculatePurchaseReturnValue({ receivedQuantity: '3', requestedQuantity: '1', previouslyReturnedQuantity: '1', receivedCost: '10.00', previouslyReturnedCost: first.returnCost.toFixed(2) });
    const final = calculatePurchaseReturnValue({ receivedQuantity: '3', requestedQuantity: '1', previouslyReturnedQuantity: '2', receivedCost: '10.00', previouslyReturnedCost: first.returnCost.plus(second.returnCost).toFixed(2) });
    expect([first.returnCost.toFixed(2), second.returnCost.toFixed(2), final.returnCost.toFixed(2)]).toEqual(['3.33', '3.33', '3.34']);
  });

  it('rejects quantities beyond the received remainder and inconsistent historical cost', () => {
    expect(() => calculatePurchaseReturnValue({ receivedQuantity: '2', requestedQuantity: '1', previouslyReturnedQuantity: '1.5', receivedCost: '20.00', previouslyReturnedCost: '15.00' })).toThrow('PURCHASE_RETURN_QUANTITY_EXCEEDS_RECEIVED');
    expect(() => calculatePurchaseReturnValue({ receivedQuantity: '2', requestedQuantity: '1', previouslyReturnedQuantity: '0', receivedCost: '20.00', previouslyReturnedCost: '21.00' })).toThrow('PURCHASE_RETURN_COST_RECONCILIATION_REQUIRED');
  });

  it('removes inventory at carrying value and assigns the final cent on the last removal', () => {
    const first = calculateInventoryReturnCost({ onHandQuantity: '3', requestedQuantity: '1', stockValue: '10.00' });
    const second = calculateInventoryReturnCost({ onHandQuantity: first.remainingQuantity.toString(), requestedQuantity: '1', stockValue: first.remainingStockValue.toFixed(2) });
    const final = calculateInventoryReturnCost({ onHandQuantity: second.remainingQuantity.toString(), requestedQuantity: '1', stockValue: second.remainingStockValue.toFixed(2) });
    expect([first.stockCost.toFixed(2), second.stockCost.toFixed(2), final.stockCost.toFixed(2)]).toEqual(['3.33', '3.34', '3.33']);
    expect(final.remainingStockValue.toFixed(2)).toBe('0.00');
  });
});
