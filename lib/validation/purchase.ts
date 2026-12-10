import { z } from 'zod';

const currency = z.string().regex(/^\d{1,12}(?:\.\d{1,2})?$/);
const positiveCurrency = currency.refine(value => Number(value) > 0);
const quantity = z.string().regex(/^\d{1,12}(?:\.\d{1,3})?$/).refine(value => Number(value) > 0);

export const purchaseSchema = z.object({
  purchaseId: z.string().uuid(),
  supplierId: z.string().uuid(),
  supplierInvoiceNumber: z.string().trim().min(1).max(80),
  divisionId: z.string().min(1).max(64),
  locationId: z.string().min(1).max(64),
  items: z.array(z.object({ productId: z.string().uuid(), quantity, unitCost: currency }).strict()).min(1).max(100),
  freightCost: currency.default('0.00'),
  otherLandedCost: currency.default('0.00'),
  invoiceDiscount: currency.default('0.00'),
  cashSessionId: z.string().uuid().optional(),
  payments: z.array(z.object({ method: z.enum(['cash','bank_transfer','supplier_advance']), amount: positiveCurrency }).strict()).max(20).default([]),
  originMode: z.enum(['online','offline']).default('online'),
  occurredAt: z.string().datetime().optional(),
  notes: z.string().trim().max(500).default('')
}).strict().superRefine((value, context) => {
  const hasCashPayment = value.payments.some(payment => payment.method === 'cash');
  if (hasCashPayment && !value.cashSessionId) {
    context.addIssue({ code: z.ZodIssueCode.custom, path: ['cashSessionId'], message: 'Cash purchase payments require an open cash session.' });
  }
  if (!hasCashPayment && value.cashSessionId) {
    context.addIssue({ code: z.ZodIssueCode.custom, path: ['cashSessionId'], message: 'Cash sessions can only be attached to cash purchase payments.' });
  }
});

export type PurchaseDraft = z.infer<typeof purchaseSchema>;
