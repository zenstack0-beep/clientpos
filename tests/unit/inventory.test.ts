import { describe, expect, it } from 'vitest';
import { adjustInventory, receiveMovement, transferStock } from '../../modules/inventory/movements';
import { transferSchema } from '../../lib/validation/transfer';
import { adjustmentSchema } from '../../lib/validation/adjustment';

describe('inventory movement costing', () => {
  it('records a receipt at exact quantity and rounds financial value once', () => {
    const result = receiveMovement({ id: 'm1', operationId: 'o1', productId: 'p1', divisionId: 'aquarium-shop', locationId: 'shop', quantity: '2.5', unitCost: '3.33', occurredAt: '2026-12-10T00:00:00.000Z' }, { quantity: '0.000', averageUnitCost: '0.00000000' });
    expect(result.balance).toEqual({ quantity: '2.500', averageUnitCost: '3.33000000' });
    expect(result.movement.totalCost).toBe('8.33');
  });

  it('moves stock at source cost without recognizing internal revenue', () => {
    const result = transferStock({ operationId: 'op1', transferId: 'tr1', productId: 'p1', divisionId: 'aquarium-shop', sourceLocationId: 'warehouse', destinationLocationId: 'shop', quantity: '2', occurredAt: '2026-12-10T00:00:00.000Z' }, { quantity: '5.000', averageUnitCost: '7.25000000' }, { quantity: '1.000', averageUnitCost: '5.00000000' });
    expect(result.source.quantity).toBe('3.000');
    expect(result.destination.quantity).toBe('3.000');
    expect(result.destination.averageUnitCost).toBe('6.50000000');
    expect(result.movements.map(move => move.totalCost)).toEqual(['14.50', '14.50']);
    expect(result.internalRevenue).toBe('0.00');
  });

  it('transfers all LKR 10.00 of book value in three separate one-unit moves', () => {
    let source = { quantity: '3.000', averageUnitCost: '3.33333333', stockValue: '10.00' };
    let destination = { quantity: '0.000', averageUnitCost: '0.00000000', stockValue: '0.00' };
    const values = [];
    for (let i = 0; i < 3; i++) {
      const result = transferStock({ operationId: String(i), transferId: String(i), productId: 'p1', divisionId: 'aquarium-shop', sourceLocationId: 'warehouse', destinationLocationId: 'shop', quantity: '1', occurredAt: '2026-12-10T00:00:00.000Z' }, source, destination);
      source = result.source; destination = result.destination;
      values.push(result.movements[0].totalCost);
    }
    expect(values).toEqual(['3.33', '3.34', '3.33']);
    expect(source).toMatchObject({ quantity: '0.000', stockValue: '0.00' });
    expect(destination).toMatchObject({ quantity: '3.000', stockValue: '10.00' });
  });

  it('validates positive transfer quantities and rejects unexpected fields', () => {
    const transfer = { transferId: 'b9afdd3e-8057-4b91-a861-33f83b4d70e1', divisionId: 'aquarium-shop', sourceLocationId: 'warehouse', destinationLocationId: 'shop', productId: '8d5d812c-e4a3-4329-bd00-26af49edc87f', quantity: '1.250' };
    expect(transferSchema.parse(transfer).originMode).toBe('online');
    expect(transferSchema.safeParse({ ...transfer, quantity: '0' }).success).toBe(false);
    expect(transferSchema.safeParse({ ...transfer, secret: 'unexpected' }).success).toBe(false);
  });

  it('increases stock at the supplied unit cost and preserves weighted average cost', () => {
    const result = adjustInventory({ operationId: 'op2', adjustmentId: 'ad2', productId: 'p1', divisionId: 'aquarium-shop', locationId: 'shop', quantityDelta: '2', unitCost: '5.00', occurredAt: '2026-12-10T00:00:00.000Z' }, { quantity: '1.000', averageUnitCost: '4.00000000' }, 0);
    expect(result.balance).toEqual({ quantity: '3.000', averageUnitCost: '4.66666667', stockValue: '14.00' });
    expect(result.quantityDelta).toBe('2');
    expect(result.totalCost).toBe('10.00');
  });

  it('decreases stock at its current average cost', () => {
    const result = adjustInventory({ operationId: 'op3', adjustmentId: 'ad3', productId: 'p1', divisionId: 'aquarium-shop', locationId: 'shop', quantityDelta: '-1.25', occurredAt: '2026-12-10T00:00:00.000Z' }, { quantity: '3.000', averageUnitCost: '6.25000000' }, 2);
    expect(result.balance).toEqual({ quantity: '1.750', averageUnitCost: '6.25142857', stockValue: '10.94' });
    expect(result.totalCost).toBe('7.81');
  });

  it('posts the exact remaining recorded value on a final count decrease', () => {
    const result = adjustInventory({ operationId: 'op-final', adjustmentId: 'ad-final', productId: 'p1', divisionId: 'aquarium-shop', locationId: 'shop', quantityDelta: '-1', occurredAt: '2026-12-10T00:00:00Z' }, { quantity: '1.000', averageUnitCost: '3.33333333', stockValue: '3.34' }, 0);
    expect(result.balance).toMatchObject({ quantity: '0.000', stockValue: '0.00' });
    expect(result.movement.totalCost).toBe('3.34');
  });

  it('rejects a count decrease that would make stock negative', () => {
    expect(() => adjustInventory({ operationId: 'op4', adjustmentId: 'ad4', productId: 'p1', divisionId: 'aquarium-shop', locationId: 'shop', quantityDelta: '-2', occurredAt: '2026-12-10T00:00:00.000Z' }, { quantity: '1.000', averageUnitCost: '6.25000000' }, 0)).toThrow();
  });

  it('requires cost for stock increases and a note when the reason is Other', () => {
    const base = { adjustmentId: 'b9afdd3e-8057-4b91-a861-33f83b4d70e1', divisionId: 'aquarium-shop', locationId: 'shop', productId: '8d5d812c-e4a3-4329-bd00-26af49edc87f', quantityDelta: '2', reason: 'found' };
    expect(adjustmentSchema.safeParse(base).success).toBe(false);
    expect(adjustmentSchema.safeParse({ ...base, unitCost: '4.50' }).success).toBe(true);
    expect(adjustmentSchema.safeParse({ ...base, unitCost: '4.50', reason: 'other' }).success).toBe(false);
    expect(adjustmentSchema.safeParse({ ...base, unitCost: '4.50', reason: 'other', notes: 'Store recount' }).success).toBe(true);
  });
});
