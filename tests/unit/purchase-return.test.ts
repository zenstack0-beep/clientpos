import { describe, expect, it, vi } from 'vitest';
import { availablePurchaseRefundTenders } from '@/modules/purchasing/refund-method';
import type { ClientSession, Db } from 'mongodb';
import { ensurePurchaseReturnVarianceAccount } from '@/migrations/0010-purchase-returns';
import { createPurchaseReturnInTransaction } from '@/modules/purchasing/returns';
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

  it('restricts a void to the owner and an online supplier-credit reversal', async () => {
    const intent = { ...base, voidPurchase: true, refundMethod: 'supplier_credit', cashSessionId: undefined };
    const draft = purchaseReturnSchema.parse(intent);
    expect(purchaseReturnSchema.safeParse({ ...intent, originMode: 'offline' }).success).toBe(false);
    expect(purchaseReturnSchema.safeParse({ ...intent, refundMethod: 'bank_transfer' }).success).toBe(false);
    const database = { collection: vi.fn() } as unknown as Db;
    await expect(createPurchaseReturnInTransaction(database, {} as ClientSession, { id: 'manager', role: 'manager' }, draft)).rejects.toThrow('PURCHASE_VOID_NOT_AUTHORIZED');
    expect(database.collection).not.toHaveBeenCalled();
  });

  it('ignores exhausted and zero-value tenders when choosing the purchase-return payment method', () => {
    expect(availablePurchaseRefundTenders([{ method: 'cash', available: '0.00' }])).toEqual([]);
    expect(availablePurchaseRefundTenders([{ method: 'cash', available: '0.00' }, { method: 'bank_transfer', available: '500.00' }]))
      .toEqual([{ method: 'bank_transfer', available: '500.00' }]);
  });

  it('provisions the existing variance account idempotently without replacing configured accounts', async () => {
    const updateOne = vi.fn().mockResolvedValue({});
    const database = { collection: vi.fn().mockReturnValue({ updateOne }) } as unknown as Db;
    const session = {} as ClientSession;
    await ensurePurchaseReturnVarianceAccount(database, session);
    expect(database.collection).toHaveBeenCalledWith('chart_of_accounts');
    expect(updateOne).toHaveBeenCalledWith({ id: 'account-5200' }, {
      $setOnInsert: expect.objectContaining({ _id: 'blue-water-system-account-5200', type: 'expense', active: true, code: '5200' })
    }, { upsert: true, session });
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
