import { z } from 'zod';

const currency = z.string().regex(/^\d{1,12}(?:\.\d{1,2})?$/);
const positiveCurrency = currency.refine(value => Number(value) > 0);
const quantity = z.string().regex(/^\d{1,12}(?:\.\d{1,3})?$/).refine(value => Number(value) > 0);

const discountSelection = z.object({
  mode: z.enum(['amount', 'percent']),
  value: currency
}).strict().refine(row => row.mode !== 'percent' || Number(row.value) <= 100);

export const saleSchema = z.object({
  saleId: z.string().uuid(),
  cashSessionId: z.string().uuid().optional(),
  divisionId: z.string().min(1).max(64),
  locationId: z.string().min(1).max(64),
  customerId: z.union([z.string().uuid(), z.literal('')]).optional().transform(value => value || undefined),
  items: z.array(z.object({ productId: z.string().uuid(), quantity, discountAmount: currency.default('0.00'), discount: discountSelection.optional() }).strict()).min(1).max(100),
  invoiceDiscount: currency.default('0.00'),
  invoiceDiscountSelection: discountSelection.optional(),
  payments: z.array(z.object({ method: z.enum(['cash','card','bank_transfer','cheque','customer_advance']), amount: positiveCurrency }).strict()).max(20).default([]),
  originMode: z.enum(['online','offline']).default('online'),
  occurredAt: z.string().datetime().optional(),
  notes: z.string().trim().max(500).default('')
}).strict().superRefine((row, ctx) => {
  if (row.divisionId !== 'aquarium-shop' && row.payments.some(payment => payment.method === 'cheque')) ctx.addIssue({ code: 'custom', path: ['payments'], message: 'Cheque is only available for Shop sales.' });
  if (row.invoiceDiscountSelection && Number(row.invoiceDiscount) !== 0) ctx.addIssue({ code: 'custom', path: ['invoiceDiscount'], message: 'Select one invoice discount.' });
  for (const [index, item] of row.items.entries()) {
    if (item.discount && Number(item.discountAmount) !== 0) ctx.addIssue({ code: 'custom', path: ['items', index, 'discountAmount'], message: 'Select one item discount.' });
  }
});

export type SaleDraft = z.infer<typeof saleSchema>;
