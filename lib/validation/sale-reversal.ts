import { z } from 'zod';

export const saleReversalSchema = z.object({
  reversalId: z.string().uuid(),
  cashSessionId: z.string().uuid().optional(),
  reason: z.string().trim().min(2).max(240)
}).strict();

export type SaleReversalDraft = z.infer<typeof saleReversalSchema>;
