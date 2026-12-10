import { describe, expect, it } from 'vitest';
import { hasPermission } from '../../lib/auth/permissions';
import { saleSchema } from '../../lib/validation/sale';

const validSale = {
  saleId: 'b9afdd3e-8057-4b91-a861-33f83b4d70e1',
  divisionId: 'aquarium-shop', locationId: 'aquarium-shop',
  items: [{ productId: '6ded7790-803b-4b2d-81e0-470859cb54d7', quantity: '1.25' }],
  payments: [{ method: 'cash', amount: '15.00' }]
};

describe('shop sale authorization and request validation', () => {
  it('applies defaults and validates decimal-safe sale inputs', () => {
    const parsed = saleSchema.parse(validSale);
    expect(parsed.invoiceDiscount).toBe('0.00');
    expect(parsed.items[0].discountAmount).toBe('0.00');
    expect(parsed.originMode).toBe('online');
    expect(parsed.payments[0].amount).toBe('15.00');
  });

  it('rejects zero quantities, zero payments, card data and unknown fields', () => {
    expect(saleSchema.safeParse({ ...validSale, items: [{ ...validSale.items[0], quantity: '0' }] }).success).toBe(false);
    expect(saleSchema.safeParse({ ...validSale, payments: [{ method: 'cash', amount: '0.00' }] }).success).toBe(false);
    expect(saleSchema.safeParse({ ...validSale, cardNumber: '4111111111111111' }).success).toBe(false);
  });

  it('allows credit, discounts and price overrides only for authorized management roles', () => {
    expect(hasPermission('cashier', 'sales.create')).toBe(true);
    expect(hasPermission('cashier', 'sales.credit')).toBe(false);
    expect(hasPermission('cashier', 'sales.discount')).toBe(false);
    expect(hasPermission('manager', 'sales.credit')).toBe(true);
    expect(hasPermission('owner', 'sales.price.override')).toBe(true);
  });
});
