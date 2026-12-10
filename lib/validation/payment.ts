import { z } from 'zod';

const amount = z.string().regex(/^\d{1,12}(?:\.\d{1,2})?$/).refine(value => Number(value) > 0);
const commonPayment = {
  paymentId: z.string().uuid(),
  divisionId: z.string().min(1).max(64),
  amount,
  method: z.enum(['cash','card','bank_transfer']),
  originMode: z.enum(['online','offline']).default('online'),
  occurredAt: z.string().datetime().optional(),
  notes: z.string().trim().max(500).default('')
};

export const customerPaymentSchema = z.object({ ...commonPayment, customerId: z.string().uuid() }).strict();
export const supplierPaymentSchema = z.object({ ...commonPayment, supplierId: z.string().uuid() }).strict();
export type CustomerPaymentDraft = z.infer<typeof customerPaymentSchema>;
export type SupplierPaymentDraft = z.infer<typeof supplierPaymentSchema>;
