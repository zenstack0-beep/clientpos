import { describe, expect, it } from 'vitest';
import { adjustmentSeed, revisionUnavailable, type SaleRevisionSnapshot } from '@/modules/shop/sale-adjustment-draft';

const original: SaleRevisionSnapshot = {
  id: 'test', invoiceNumber: 'SHOP-01', divisionId: 'aquarium-shop', locationId: 'aquarium-shop',
  customerId: 'customer', items: [{ productId: 'p1', quantity: '2.000', discountAmount: '7.55' }], payments: []
};

describe('POS sale revision draft', () => {
  it('preloads the original quantities and actual recorded discounts into an editable draft', () => {
    const draft = adjustmentSeed(original, '/dashboard/sales?q=Bill');
    expect(draft).toMatchObject({ returnTo: '/dashboard/sales?q=Bill', customerId: 'customer',
      hadCash: false, items: [{ productId: 'p1', quantity: '2.000', discount: { mode: 'amount', value: '7.55' } }] });
    expect(adjustmentSeed(original, 'https://example.test').returnTo).toBe('/dashboard/sales');
  });

  it('rejects Shop reversals after a prior return, payment, or reversal and protects other divisions', () => {
    expect(revisionUnavailable(original, false, false)).toBe('');
    expect(revisionUnavailable(original, true, false)).toMatch(/return/);
    expect(revisionUnavailable(original, false, true)).toMatch(/payment/);
    expect(revisionUnavailable({ ...original, status: 'void' }, false, false)).toMatch(/reversed/);
    expect(revisionUnavailable({ ...original, divisionId: 'aquarium-service' }, false, false)).toMatch(/Shop/);
    expect(revisionUnavailable({ ...original, payments: [{ method: 'card', status: 'unverified', amount: '10.00' }] }, false, false)).toMatch(/external reconciliation/);
    const advance = { ...original, payments: [{ method: 'customer_advance', status: 'allocated', amount: '10.00' }] };
    expect(revisionUnavailable(advance, false, false)).toBe('');
    expect(adjustmentSeed(advance)).toMatchObject({ hadCash: false, payments: [{ method: 'customer_advance', amount: '10.00' }] });
  });
});
