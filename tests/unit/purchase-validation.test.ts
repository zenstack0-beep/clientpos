import { describe, expect, it } from 'vitest';
import { purchaseSchema } from '../../lib/validation/purchase';

const validPurchase = {
  purchaseId: 'b9afdd3e-8057-4b91-a861-33f83b4d70e1',
  supplierId: '8d5d812c-e4a3-4329-bd00-26af49edc87f',
  supplierInvoiceNumber: 'SUP-1001', divisionId: 'aquarium-shop', locationId: 'main-warehouse',
  items: [{ productId: '6ded7790-803b-4b2d-81e0-470859cb54d7', quantity: '2.5', unitCost: '100.00' }],
  cashSessionId: 'f3820f95-0c7b-4c1b-9247-b5dd11bd6e98',
  payments: [{ method: 'cash', amount: '200.00' }]
};

describe('purchase request validation', () => {
  it('accepts fractional goods receiving and defaults landed cost fields', () => {
    const parsed = purchaseSchema.parse(validPurchase);
    expect(parsed.freightCost).toBe('0.00');
    expect(parsed.otherLandedCost).toBe('0.00');
    expect(parsed.invoiceDiscount).toBe('0.00');
    expect(parsed.originMode).toBe('online');
  });

  it('accepts browser decimal input and treats cleared optional costs as zero', () => {
    const parsed = purchaseSchema.parse({ ...validPurchase, cashSessionId: undefined, payments: [],
      freightCost: '', otherLandedCost: ' ', invoiceDiscount: '', items: [{ ...validPurchase.items[0], quantity: '.5' }] });
    expect(parsed.items[0].quantity).toBe('0.5');
    expect([parsed.freightCost, parsed.otherLandedCost, parsed.invoiceDiscount]).toEqual(['0.00', '0.00', '0.00']);
    expect(purchaseSchema.safeParse({ ...validPurchase, items: [{ ...validPurchase.items[0], quantity: '.0001' }] }).success).toBe(false);
  });

  it('rejects zero quantity, card details, and payment values outside the bill', () => {
    expect(purchaseSchema.safeParse({ ...validPurchase, items: [{ ...validPurchase.items[0], quantity: '0' }] }).success).toBe(false);
    expect(purchaseSchema.safeParse({ ...validPurchase, items: [{ ...validPurchase.items[0], unitCost: '-1.00' }] }).success).toBe(false);
    expect(purchaseSchema.safeParse({ ...validPurchase, payments: [{ method: 'cash', amount: '0.00' }] }).success).toBe(false);
    expect(purchaseSchema.safeParse({ ...validPurchase, cardNumber: '4111111111111111' }).success).toBe(false);
  });

  it('requires a cash session only when the purchase includes a cash payment', () => {
    expect(purchaseSchema.safeParse({ ...validPurchase, cashSessionId: undefined }).success).toBe(false);
    expect(purchaseSchema.safeParse({ ...validPurchase, cashSessionId: undefined, payments: [{ method: 'bank_transfer', amount: '200.00' }] }).success).toBe(true);
    expect(purchaseSchema.safeParse({ ...validPurchase, payments: [{ method: 'bank_transfer', amount: '200.00' }], cashSessionId: validPurchase.cashSessionId }).success).toBe(false);
  });
});
