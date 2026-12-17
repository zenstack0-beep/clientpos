import { z } from 'zod';

const positiveQuantity = z.string().regex(/^\d{1,12}(?:\.\d{1,3})?$/).refine(value => Number(value) > 0);

export const saleReturnSchema = z.object({
  returnId: z.string().uuid(),
  saleId: z.string().uuid(),
  cashSessionId: z.string().uuid().optional(),
  divisionId: z.string().min(1).max(64),
  lines: z.array(z.object({ lineIndex: z.number().int().min(0).max(99), quantity: positiveQuantity, restock: z.boolean().optional() }).strict()).min(1).max(100),
  refundMethod: z.enum(['cash', 'card', 'bank_transfer', 'cheque', 'customer_credit']),
  reason: z.string().trim().min(2).max(240),
  originMode: z.enum(['online', 'offline']).default('online'),
  occurredAt: z.string().datetime().optional(),
  notes: z.string().trim().max(500).default('')
}).strict().superRefine((value, context) => {
  if (value.refundMethod === 'cheque' && value.divisionId !== 'aquarium-shop') context.addIssue({ code: 'custom', path: ['refundMethod'], message: 'Cheque is only available for Shop returns.' });
  if (new Set(value.lines.map(line => line.lineIndex)).size !== value.lines.length) {
    context.addIssue({ code: 'custom', path: ['lines'], message: 'Each invoice line can appear only once.' });
  }
  if (value.refundMethod === 'cash' && !value.cashSessionId) {
    context.addIssue({ code: 'custom', path: ['cashSessionId'], message: 'Cash refunds require an open cash session.' });
  }
  if (value.refundMethod !== 'cash' && value.cashSessionId) {
    context.addIssue({ code: 'custom', path: ['cashSessionId'], message: 'Cash sessions can only be attached to cash refunds.' });
  }
});

export type SaleReturnDraft = z.infer<typeof saleReturnSchema>;
