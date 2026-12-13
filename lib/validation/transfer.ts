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
