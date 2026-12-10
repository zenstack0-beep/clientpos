import { z } from 'zod';

const count = z.string().regex(/^\d{1,10}$/).refine(value => Number(value) > 0);

export const farmProductionSchema = z.object({
  batchId: z.string().uuid(),
  divisionId: z.literal('fish-farm'),
  batchCode: z.string().trim().min(2).max(40),
  species: z.string().trim().min(2).max(100),
  tankLabel: z.string().trim().max(80).default(''),
  quantity: count,
  occurredAt: z.string().datetime().optional(),
  notes: z.string().trim().max(500).default(''),
  originMode: z.enum(['online', 'offline']).default('online')
}).strict();

export const farmMortalitySchema = z.object({
  eventId: z.string().uuid(),
  divisionId: z.literal('fish-farm'),
  batchId: z.string().uuid(),
  quantity: count,
  occurredAt: z.string().datetime().optional(),
  reason: z.string().trim().min(2).max(200),
  notes: z.string().trim().max(500).default(''),
  originMode: z.enum(['online', 'offline']).default('online')
}).strict();

export type FarmProductionDraft = z.infer<typeof farmProductionSchema>;
export type FarmMortalityDraft = z.infer<typeof farmMortalitySchema>;
