import { z } from 'zod';
import { farmSellingUnitPrice } from './farm-price';

const count = z.string().regex(/^\d{1,10}$/).refine(value => Number(value) > 0);
const uuid = z.string().uuid();

export const farmTankCreateSchema = z.object({
  tankId: uuid,
  eventId: uuid,
  divisionId: z.literal('fish-farm'),
  name: z.string().trim().min(2).max(80),
  type: z.enum(['tank', 'pond']),
  capacityLitres: z.string().regex(/^\d{1,8}(?:\.\d{1,2})?$/).refine(value => Number(value) > 0),
  status: z.literal('active').default('active'),
  location: z.string().trim().max(120).default(''),
  notes: z.string().trim().max(500).default(''),
  occurredAt: z.string().datetime().optional(),
  originMode: z.enum(['online', 'offline']).default('online')
}).strict();

export const farmTankStatusSchema = z.object({
  tankId: uuid,
  eventId: uuid,
  divisionId: z.literal('fish-farm'),
  status: z.enum(['active', 'maintenance', 'inactive']),
  occurredAt: z.string().datetime().optional(),
  notes: z.string().trim().max(500).default(''),
  originMode: z.literal('online').default('online')
}).strict();

export const farmProductionSchema = z.object({
  batchId: z.string().uuid(),
  divisionId: z.literal('fish-farm'),
  batchCode: z.string().trim().min(2).max(40),
  species: z.string().trim().min(2).max(100),
  tankId: uuid.optional(),
  tankLabel: z.string().trim().max(80).default(''),
  sellingUnitPrice: farmSellingUnitPrice.optional(),
  quantity: count,
  occurredAt: z.string().datetime().optional(),
  notes: z.string().trim().max(500).default(''),
  originMode: z.enum(['online', 'offline']).default('online')
}).strict();

export const farmMortalitySchema = z.object({
  eventId: z.string().uuid(),
  divisionId: z.literal('fish-farm'),
  batchId: z.string().uuid(),
  tankId: uuid.optional(),
  quantity: count,
  occurredAt: z.string().datetime().optional(),
  reason: z.string().trim().min(2).max(200),
  notes: z.string().trim().max(500).default(''),
  originMode: z.enum(['online', 'offline']).default('online')
}).strict();

export type FarmProductionDraft = z.infer<typeof farmProductionSchema>;
export type FarmMortalityDraft = z.infer<typeof farmMortalitySchema>;
export type FarmTankCreateDraft = z.infer<typeof farmTankCreateSchema>;
export type FarmTankStatusDraft = z.infer<typeof farmTankStatusSchema>;
