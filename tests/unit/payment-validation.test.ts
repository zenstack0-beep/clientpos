import { describe, expect, it } from 'vitest';
import { customerPaymentSchema, supplierPaymentSchema } from '../../lib/validation/payment';
import { hasPermission } from '../../lib/auth/permissions';

const validCustomerPayment = {
  paymentId: 'b9afdd3e-8057-4b91-a861-33f83b4d70e1', customerId: '8d5d812c-e4a3-4329-bd00-26af49edc87f',
  cashSessionId: '7d2a11fd-9094-40bf-8a6f-e99dba351bb6', divisionId: 'aquarium-shop', amount: '250.00', method: 'cash'
};

describe('customer and supplier payment validation', () => {
  it('validates a positive receipt and defaults its origin and notes', () => {
    const result = customerPaymentSchema.parse(validCustomerPayment);
    expect(result.originMode).toBe('online');
    expect(result.notes).toBe('');
    expect(supplierPaymentSchema.parse({ paymentId: validCustomerPayment.paymentId, supplierId: validCustomerPayment.customerId, cashSessionId: validCustomerPayment.cashSessionId, divisionId: validCustomerPayment.divisionId, amount: validCustomerPayment.amount, method: validCustomerPayment.method }).method).toBe('cash');
  });

  it('rejects zero amounts and sensitive card fields', () => {
    expect(customerPaymentSchema.safeParse({ ...validCustomerPayment, amount: '0.00' }).success).toBe(false);
    expect(customerPaymentSchema.safeParse({ ...validCustomerPayment, cardNumber: '4111111111111111' }).success).toBe(false);
  });

  it('requires a cash session for cash and rejects sessions on non-cash tenders', () => {
    expect(customerPaymentSchema.safeParse({ ...validCustomerPayment, cashSessionId: undefined }).success).toBe(false);
    expect(customerPaymentSchema.safeParse({ ...validCustomerPayment, method: 'bank_transfer' }).success).toBe(false);
    expect(customerPaymentSchema.safeParse({ ...validCustomerPayment, method: 'bank_transfer', cashSessionId: undefined }).success).toBe(true);
    expect(supplierPaymentSchema.safeParse({ paymentId: validCustomerPayment.paymentId, supplierId: validCustomerPayment.customerId, divisionId: validCustomerPayment.divisionId, amount: validCustomerPayment.amount, method: 'cash', cashSessionId: validCustomerPayment.cashSessionId }).success).toBe(true);
  });

  it('grants customer receipts to cashiers and supplier payments to accountants', () => {
    expect(hasPermission('cashier', 'customers.payment')).toBe(true);
    expect(hasPermission('cashier', 'suppliers.payment')).toBe(false);
    expect(hasPermission('accountant', 'suppliers.payment')).toBe(true);
  });
});
