import { z } from 'zod';

export const serviceFuelDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine(value => {
  const date = new Date(value + 'T00:00:00Z');
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
});

export const serviceFuelVehicle = z.string().trim().max(32)
  .transform(value => value.replace(/ +/g, ' ').toUpperCase())
  .pipe(z.string().regex(/^[\p{L}\p{N}][\p{L}\p{N} -]{0,31}$/u));

export const serviceFuelDraftSchema = z.object({
  eventId: z.string().uuid(),
  refuelDate: serviceFuelDate,
  vehicle: serviceFuelVehicle,
  amount: z.string().trim().regex(/^\d{1,9}(?:\.\d{1,2})?$/).refine(value => Number(value) > 0),
  litres: z.string().trim().regex(/^\d{1,5}(?:\.\d{1,3})?$/).refine(value => Number(value) > 0).optional(),
  reference: z.string().trim().max(120).default(''),
  notes: z.string().trim().max(300).default('')
}).strict();

export const serviceFuelFiltersSchema = z.object({
  from: z.union([z.literal(''), serviceFuelDate]).default(''),
  to: z.union([z.literal(''), serviceFuelDate]).default(''),
  vehicle: z.union([z.literal(''), serviceFuelVehicle]).default('')
}).refine(({ from, to }) => !from || !to || from <= to);

export type ServiceFuelDraft = z.infer<typeof serviceFuelDraftSchema>;
export type ServiceFuelFilters = z.infer<typeof serviceFuelFiltersSchema>;
