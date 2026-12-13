import { z } from 'zod';

// Number inputs can submit a leading-point decimal or an empty optional
// adjustment. Preserve existing canonical payloads for idempotent replay.
const decimalInput = (value: unknown) => typeof value === 'string' ? value.trim().replace(/^\.(?=\d)/, '0.') : value;
const currency = z.string().regex(/^\d{1,12}(?:\.\d{1,2})?$/);
const unitCost = z.preprocess(decimalInput, currency);
const positiveCurrency = z.preprocess(decimalInput, currency.refine(value => Number(value) > 0));
const quantity = z.preprocess(decimalInput, z.string().regex(/^\d{1,12}(?:\.\d{1,3})?$/).refine(value => Number(value) > 0));
const optionalCost = z.preprocess(value => {
  const normalized = decimalInput(value);
  return normalized === '' ? undefined : normalized;
}, currency.default('0.00'));

export const purchaseSchema = z.object({
  purchaseId: z.string().uuid(),
  supplierId: z.string().uuid(),
  supplierInvoiceNumber: z.string().trim().min(1).max(80),
  divisionId: z.string().min(1).max(64),
  locationId: z.string().min(1).max(64),
  items: z.array(z.object({ productId: z.string().uuid(), quantity, unitCost, allocations: z.array(z.object({ locationId: z.enum(['aquarium-shop', 'fish-farm', 'aquarium-service']), quantity }).strict()).min(1).max(3).optional() }).strict()).min(1).max(100),
  freightCost: optionalCost,
  otherLandedCost: optionalCost,
  invoiceDiscount: optionalCost,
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
