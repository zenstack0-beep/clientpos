import { describe, expect, it } from 'vitest';
import { inventoryHistoryFilter, inventoryHistoryProjection } from '@/modules/inventory/history';

describe('inventory movement history', () => {
  it('limits history to the caller-provided permitted locations', () => {
    expect(inventoryHistoryFilter(['shop', 'farm', 'shop'])).toEqual({ locationId: { $in: ['shop', 'farm'] } });
    expect(inventoryHistoryFilter([])).toEqual({ locationId: { $in: [] } });
  });

  it('omits all movement cost fields unless the reader has accounting access', () => {
    const restricted = inventoryHistoryProjection(false);
    expect(restricted).not.toHaveProperty('unitCost');
    expect(restricted).not.toHaveProperty('totalCost');
    expect(inventoryHistoryProjection(true)).toMatchObject({ unitCost: 1, totalCost: 1 });
  });
});
