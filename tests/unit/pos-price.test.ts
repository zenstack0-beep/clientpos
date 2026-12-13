import { describe, expect, it } from 'vitest';
import { resolvePosUnitPrice } from '@/lib/shop/pos-price';

describe('POS price tiers', () => {
  it('uses only the selected tier and defaults to retail for walk-in sales', () => {
    const priced = { retailPrice: '150.00', wholesalePrice: '120.00' };
    expect(resolvePosUnitPrice(priced)).toBe('150.00');
    expect(resolvePosUnitPrice(priced, 'retail')).toBe('150.00');
    expect(resolvePosUnitPrice(priced, 'wholesale')).toBe('120.00');
  });

  it('does not substitute a price for missing or malformed tier values', () => {
    for (const wholesalePrice of [undefined, null, '', ' ', 'NaN', '-5', 'Infinity']) {
      expect(resolvePosUnitPrice({ retailPrice: '150.00', wholesalePrice }, 'wholesale')).toBeNull();
    }
    expect(resolvePosUnitPrice({ retailPrice: '', wholesalePrice: '120.00' }, 'retail')).toBeNull();
    expect(resolvePosUnitPrice({ retailPrice: '150.00', wholesalePrice: '0.00' }, 'wholesale')).toBe('0.00');
  });
});
