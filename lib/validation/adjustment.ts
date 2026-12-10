import { z } from 'zod';

const signedQuantity = z.string()
  .regex(/^-?\d{1,12}(?:\.\d{1,3})?$/)
  .refine(value => Number.isFinite(Number(value)) && Number(value) !== 0);
const unitCost = z.string().regex(/^\d{1,12}(?:\.\d{1,2})?$/);

export const adjustmentSchema = z.object({
  adjustmentId: z.string().uuid(),
  divisionId: z.string().min(1).max(64),
  locationId: z.string().min(1).max(64),
  productId: z.string().uuid(),
  quantityDelta: signedQuantity,
  unitCost: unitCost.optional(),
  reason: z.enum(['stocktake', 'damage', 'found', 'opening-balance', 'other']),
  originMode: z.enum(['online', 'offline']).default('online'),
  occurredAt: z.string().datetime().optional(),
  notes: z.string().trim().max(500).default('')
}).strict().superRefine((value, context) => {
  if (Number(value.quantityDelta) > 0 && value.unitCost === undefined) {
    context.addIssue({ code: 'custom', path: ['unitCost'], message: 'A unit cost is required when adding stock.' });
  }
  if (Number(value.quantityDelta) < 0 && value.unitCost !== undefined) {
    context.addIssue({ code: 'custom', path: ['unitCost'], message: 'Unit cost is calculated from the current stock value when removing stock.' });
  }
  if (value.reason === 'other' && !value.notes.trim()) {
    context.addIssue({ code: 'custom', path: ['notes'], message: 'Explain the adjustment when the reason is Other.' });
  }
});

export type AdjustmentDraft = z.infer<typeof adjustmentSchema>;
