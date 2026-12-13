import { describe, expect, it, vi } from 'vitest';
import type { ClientSession, Db } from 'mongodb';
import { assertPurchaseStockUnused } from '@/modules/purchasing/void-stock-guard';

const now = new Date('2026-12-13T10:00:00.000Z');
const base = { locationId: 'main-warehouse', divisionId: 'aquarium-shop', supplierInvoiceNumber: 'inv-1', createdByUserId: 'owner',
  createdAt: now, occurredAt: now, items: [{ productId: 'fish-food', allocations: [{ locationId: 'aquarium-shop', quantity: '30', transferId: 'receipt-transfer' }] }] };
const session = {} as ClientSession;

function mockDatabase(movement: object | null, transfers: object[] = []) {
  const findOne = vi.fn().mockResolvedValue(movement);
  const find = vi.fn().mockReturnValue({ toArray: vi.fn().mockResolvedValue(transfers) });
  const collection = vi.fn((name: string) => name === 'inventory_movements' ? { findOne } : { find });
  return { db: { collection } as unknown as Db, findOne, find };
}

describe('void requires unused receipt stock', () => {
  it('checks recorded negative movements at receipt locations and exempts the initial split', async () => {
    const { db, findOne } = mockDatabase(null);
    await assertPurchaseStockUnused(db, session, base);
    expect(findOne).toHaveBeenCalledWith(expect.objectContaining({
      createdAt: { $gte: now },
      $or: [{ productId: 'fish-food', locationId: { $in: ['main-warehouse','aquarium-shop'] } }],
      operationId: { $nin: ['receipt-transfer'] },
      quantityDelta: { $lt: expect.objectContaining({ _bsontype: 'Decimal128' }) }
    }), expect.objectContaining({ session }));
  });
  it('blocks when any matching outbound movement exists, independently of current stock', async () => {
    const { db } = mockDatabase({ _id: 'sale-movement' });
    await expect(assertPurchaseStockUnused(db, session, base)).rejects.toThrow('PURCHASE_VOID_STOCK_USED');
  });
  it('permits only exactly matched legacy transfers, not ambiguous split history', async () => {
    const legacy = { ...base, items: [{ productId: 'fish-food', allocations: [{ locationId: 'aquarium-shop', quantity: '30' }] }] };
    const exact = mockDatabase(null, [{ id: 'legacy-transfer' }]);
    await assertPurchaseStockUnused(exact.db, session, legacy);
    expect(exact.findOne).toHaveBeenCalledWith(expect.objectContaining({ operationId: { $nin: ['legacy-transfer'] } }), expect.anything());
    const ambiguous = mockDatabase(null, [{ id: 'legacy-transfer' }, { id: 'another-transfer' }]);
    await expect(assertPurchaseStockUnused(ambiguous.db, session, legacy)).rejects.toThrow('PURCHASE_VOID_HISTORY_UNAVAILABLE');
  });
});
