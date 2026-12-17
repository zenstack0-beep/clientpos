import { z } from 'zod';
import { farmSellingUnitPrice } from './farm-price';

const line = z.object({
  batchId: z.string().uuid(),
  quantity: z.number().int().positive().max(1_000_000_000),
  unitPrice: farmSellingUnitPrice.refine(value => Number(value) > 0, 'Enter a positive selling price.')
}).strict();

export const farmSaleSchema = z.object({
  saleId: z.string().uuid(),
  paymentMethod: z.enum(['cash', 'bank_transfer', 'cheque', 'credit']),
  customerId: z.uuid().optional(),
  reference: z.string().trim().max(100).default(''),
  lines: z.array(line).min(1).max(30)
}).strict().refine(value => new Set(value.lines.map(row => row.batchId)).size === value.lines.length, {
  message: 'Choose each farm batch only once.', path: ['lines']
}).refine(value => value.paymentMethod !== 'credit' || Boolean(value.customerId), {
  message: 'Select an active customer for a credit sale.', path: ['customerId']
});

export type FarmSaleDraft = z.infer<typeof farmSaleSchema>;
