import { z } from 'zod';

const amount = z.string().regex(/^\d{1,12}(?:\.\d{1,2})?$/).refine(value => Number(value) > 0);
const commonPayment = {
  paymentId: z.string().uuid(),
  cashSessionId: z.string().uuid().optional(),
  divisionId: z.string().min(1).max(64),
  amount,
  method: z.enum(['cash','card','bank_transfer']),
  originMode: z.enum(['online','offline']).default('online'),
  occurredAt: z.string().datetime().optional(),
  notes: z.string().trim().max(500).default('')
};

function cashSessionMatchesMethod(value: { method: 'cash' | 'card' | 'bank_transfer'; cashSessionId?: string }, context: z.RefinementCtx) {
  if (value.method === 'cash' && !value.cashSessionId) context.addIssue({ code: z.ZodIssueCode.custom, path: ['cashSessionId'], message: 'Cash payments require an open cash session.' });
  if (value.method !== 'cash' && value.cashSessionId) context.addIssue({ code: z.ZodIssueCode.custom, path: ['cashSessionId'], message: 'Cash sessions can only be attached to cash payments.' });
}

export const customerPaymentSchema = z.object({ ...commonPayment, customerId: z.string().uuid() }).strict().superRefine(cashSessionMatchesMethod);
export const supplierPaymentSchema = z.object({ ...commonPayment, supplierId: z.string().uuid(), applyToOpenPurchasesOnly: z.literal(true).optional() }).strict().superRefine(cashSessionMatchesMethod);
export type CustomerPaymentDraft = z.infer<typeof customerPaymentSchema>;
export type SupplierPaymentDraft = z.infer<typeof supplierPaymentSchema>;
