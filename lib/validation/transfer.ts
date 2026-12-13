import { z } from 'zod';

const positiveQuantity = z.string().regex(/^\d{1,12}(?:\.\d{1,3})?$/).refine(value => Number(value) > 0);

export const transferSchema = z.object({
  transferId: z.string().uuid(),
  divisionId: z.string().min(1).max(64),
  destinationDivisionId: z.string().min(1).max(64).optional(),
  sourceLocationId: z.string().min(1).max(64),
  destinationLocationId: z.string().min(1).max(64),
  productId: z.string().uuid(),
  quantity: positiveQuantity,
  originMode: z.enum(['online', 'offline']).default('online'),
  occurredAt: z.string().datetime().optional(),
  notes: z.string().trim().max(500).default('')
}).strict();

export type TransferDraft = z.infer<typeof transferSchema>;

export const MAX_TRANSFER_LINES = 30;
export const batchTransferSchema = transferSchema.omit({ productId: true, quantity: true }).extend({
  items: z.array(z.object({ productId: z.string().uuid(), quantity: positiveQuantity }).strict()).min(1).max(MAX_TRANSFER_LINES)
}).superRefine((draft, ctx) => {
  if (new Set(draft.items.map(item => item.productId)).size !== draft.items.length) {
    ctx.addIssue({ code: 'custom', path: ['items'], message: 'Use one line per product.' });
  }
});
export const transferCommandSchema = z.union([transferSchema, batchTransferSchema]);
export type TransferCommand = z.infer<typeof transferCommandSchema>;
