import { z } from 'zod';

const positiveQuantity = z.string().regex(/^\d{1,12}(?:\.\d{1,3})?$/).refine(value => Number(value) > 0);

export const purchaseReturnSchema = z.object({
  returnId: z.string().uuid(),
  purchaseId: z.string().uuid(),
  divisionId: z.string().min(1).max(64),
  cashSessionId: z.string().uuid().optional(),
  lines: z.array(z.object({ lineIndex: z.number().int().min(0).max(99), quantity: positiveQuantity }).strict()).min(1).max(100),
  refundMethod: z.enum(['cash', 'bank_transfer', 'supplier_credit']),
  voidPurchase: z.literal(true).optional(),
  reason: z.string().trim().min(2).max(240),
  originMode: z.enum(['online', 'offline']).default('online'),
  occurredAt: z.string().datetime().optional(),
  notes: z.string().trim().max(500).default('')
}).strict().superRefine((value, context) => {
  if (value.refundMethod === 'cash' && !value.cashSessionId) {
    context.addIssue({ code: 'custom', path: ['cashSessionId'], message: 'Cash refunds require an open cash session.' });
  }
  if (value.refundMethod !== 'cash' && value.cashSessionId) {
    context.addIssue({ code: 'custom', path: ['cashSessionId'], message: 'Cash sessions can only be attached to cash refunds.' });
  }
  if (value.voidPurchase && (value.refundMethod !== 'supplier_credit' || value.originMode !== 'online' || value.occurredAt)) {
    context.addIssue({ code: 'custom', path: ['voidPurchase'], message: 'Voiding requires an online supplier-credit reversal at the current time.' });
  }
  if (new Set(value.lines.map(line => line.lineIndex)).size !== value.lines.length) {
    context.addIssue({ code: 'custom', path: ['lines'], message: 'Each purchase line can appear only once.' });
  }
});

export type PurchaseReturnDraft = z.infer<typeof purchaseReturnSchema>;
