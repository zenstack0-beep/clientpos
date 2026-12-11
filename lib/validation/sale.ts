import { z } from 'zod';

const currency = z.string().regex(/^\d{1,12}(?:\.\d{1,2})?$/);
const positiveCurrency = currency.refine(value => Number(value) > 0);
const quantity = z.string().regex(/^\d{1,12}(?:\.\d{1,3})?$/).refine(value => Number(value) > 0);

export const saleSchema = z.object({
  saleId: z.string().uuid(),
  cashSessionId: z.string().uuid().optional(),
  divisionId: z.string().min(1).max(64),
  locationId: z.string().min(1).max(64),
  customerId: z.union([z.string().uuid(), z.literal('')]).optional().transform(value => value || undefined),
  items: z.array(z.object({ productId: z.string().uuid(), quantity, discountAmount: currency.default('0.00') }).strict()).min(1).max(100),
  invoiceDiscount: currency.default('0.00'),
  payments: z.array(z.object({ method: z.enum(['cash','card','bank_transfer','customer_advance']), amount: positiveCurrency }).strict()).max(20).default([]),
  originMode: z.enum(['online','offline']).default('online'),
  occurredAt: z.string().datetime().optional(),
  notes: z.string().trim().max(500).default('')
}).strict();

export type SaleDraft = z.infer<typeof saleSchema>;
