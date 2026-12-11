import Decimal from 'decimal.js';
import { describe, expect, it } from 'vitest';
import { saleSchema } from '@/lib/validation/sale';
import { allocateMarginSafeBillDiscount, amountForPosDiscount, posMarginHeadroom, validatePosDiscountLimit } from '@/modules/shop/pos-discounts';

const d = (x: string | number) => new Decimal(x);
describe('Shop POS discounts and margin protection', () => {
  it('calculates a fixed or percentage item discount and applies the invoice percentage after item discounts', () => {
    const merchandise = d('3000.00');
    const item = amountForPosDiscount({ mode: 'percent', value: '10' }, d('1500.00'));
    expect(item.toFixed(2)).toBe('150.00');
    const rest = amountForPosDiscount({ mode: 'percent', value: '5' }, merchandise.minus(item));
    expect(rest.toFixed(2)).toBe('142.50');
    expect(merchandise.minus(item).minus(rest).toFixed(2)).toBe('2707.50');
    expect(amountForPosDiscount({ mode: 'amount', value: '10.25' }, d(1500)).toFixed(2)).toBe('10.25');
    expect(amountForPosDiscount({ mode: 'percent', value: '.5' }, d(1500)).toFixed(2)).toBe('7.50');
  });

  it('never discounts a no-margin item and allocates only the remaining margins after item discounts', () => {
    const margin = [posMarginHeadroom(d(900), d(900)), posMarginHeadroom(d(90), d(85)), posMarginHeadroom(d(110), d(70))];
    expect(allocateMarginSafeBillDiscount(margin, d(15)).map(x => x.toFixed(2))).toEqual(['0.00','1.67','13.33']);
    expect(() => allocateMarginSafeBillDiscount(margin, d('45.01'))).toThrow('DISCOUNT_EXCEEDS_MARGIN');
    expect(posMarginHeadroom(d(500), null).toFixed(2)).toBe('0.00');
  });

  it('rejects negative, over-100%, ambiguous or over-limit discounts while allowing old fixed-amount drafts', () => {
    expect(() => amountForPosDiscount({ mode: 'percent', value: '100.01' }, d(100))).toThrow('INVALID_DISCOUNT');
    expect(() => amountForPosDiscount({ mode: 'amount', value: '-1' }, d(100))).toThrow('INVALID_DISCOUNT');
    expect(() => validatePosDiscountLimit(d('10.01'), d(100), 10)).toThrow('DISCOUNT_LIMIT_EXCEEDED');
    expect(() => validatePosDiscountLimit(d('10.00'), d(100), 10)).not.toThrow();
    const base = { saleId: '18860f70-0e1e-44a0-b698-6547d578ed95', divisionId: 'aquarium-shop', locationId: 'aquarium-shop' };
    const item = { productId: 'fa9d0c72-41d2-4e69-bf8e-618e82c68f9e', quantity: '1' };
    expect(saleSchema.safeParse({ ...base, items: [{ ...item, discountAmount: '50.00' }], invoiceDiscount: '25' }).success).toBe(true);
    expect(saleSchema.safeParse({ ...base, items: [{ ...item, discount: { mode: 'percent', value: '10' } }] }).success).toBe(true);
    expect(saleSchema.safeParse({ ...base, items: [{ ...item, discountAmount: '5.00', discount: { mode: 'percent', value: '10' } }] }).success).toBe(false);
    expect(saleSchema.safeParse({ ...base, items: [item], invoiceDiscount: '10', invoiceDiscountSelection: { mode: 'percent', value: '5' } }).success).toBe(false);
  });
});
