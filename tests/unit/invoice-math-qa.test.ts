import Decimal from 'decimal.js';
import { describe, expect, it } from 'vitest';
import { allocateInvoiceDiscount, invoicePaymentLabel } from '@/modules/shop/invoice-math';
const cents = (v: number) => new Decimal(v).div(100);
describe('invoice rounding and payment disclosure', () => {
  it('never assigns an invoice discount to a free line, including the final line', () => {
    const shares = allocateInvoiceDiscount([1, 1, 1, 0].map(cents), cents(1));
    expect(shares.map(line => line.toFixed(2))).toEqual(['0.00', '0.01', '0.00', '0.00']);
  });
  it('keeps individual shares bounded and adds exactly to the promised discount', () => {
    for (const lines of [[0, 0, 0], [1, 1, 1, 1, 0], [0, 3, 2, 8, 1], [100, 3, 2, 0]]) {
      for (let discount = 0; discount <= lines.reduce((a, b) => a + b, 0); discount++) {
        const shares = allocateInvoiceDiscount(lines.map(cents), cents(discount));
        expect(shares.reduce((sum, line) => sum.plus(line), new Decimal(0)).eq(cents(discount))).toBe(true);
        expect(shares.every((share, i) => share.gte(0) && share.lte(cents(lines[i])))).toBe(true);
      }
    }
  });
  it('does not promise verified payment when a zero-balance bank or card payment remains unverified', () => {
    expect(invoicePaymentLabel('0.00', true)).toBe('PAYMENT UNVERIFIED');
    expect(invoicePaymentLabel('0.00', false)).toBe('PAID');
    expect(invoicePaymentLabel('123.45', true)).toBe('BALANCE DUE');
  });
});
