import { z } from 'zod';

const currencyValue = z.string().regex(/^\d{1,12}(?:\.\d{1,2})?$/, 'Enter a non-negative amount with up to two decimal places.');
const quantityValue = z.string().regex(/^\d{1,12}(?:\.\d{1,3})?$/, 'Enter a non-negative quantity with up to three decimal places.');

export const productSchema = z.object({
  name: z.string().trim().min(1).max(120),
  sku: z.string().trim().min(1).max(80).regex(/^[a-zA-Z0-9._-]+$/),
  barcode: z.string().trim().max(80).regex(/^[a-zA-Z0-9._-]*$/).optional().default(''),
  description: z.string().trim().max(1000).optional().default(''),
  brand: z.string().trim().max(120).optional().default(''),
  supplierId: z.union([z.string().uuid(), z.literal('')]).optional().transform(value => value || undefined),
  category: z.string().trim().min(1).max(80),
  type: z.enum(['live_fish','equipment','accessory','food','medicine','consumable','service','non_stock']),
  unitId: z.string().trim().min(1).max(40),
  cost: currencyValue,
  retailPrice: currencyValue,
  wholesalePrice: z.union([currencyValue, z.literal('')]).optional().transform(value => value || undefined),
  minimumStock: quantityValue,
  trackStock: z.boolean().default(true)
}).strict();

export const productQuerySchema = z.object({ search: z.string().trim().max(100).optional(), category: z.string().trim().max(80).optional(), active: z.enum(['true','false']).optional() });

export const catalogCategoryCommandSchema = z.object({
  eventId: z.string().uuid(),
  expectedRevision: z.number().int().positive(),
  action: z.enum(['create', 'activate', 'deactivate']),
  category: z.string().trim().min(1).max(80).regex(/^[\p{L}\p{N}][\p{L}\p{N} &/()._-]*$/u)
}).strict();

export const productUpdateSchema = z.object({
  name: z.string().trim().min(1).max(120).optional(),
  sku: z.string().trim().min(1).max(80).regex(/^[a-zA-Z0-9._-]+$/).optional(),
  barcode: z.string().trim().max(80).regex(/^[a-zA-Z0-9._-]*$/).optional(),
  description: z.string().trim().max(1000).optional(),
  brand: z.string().trim().max(120).optional(),
  supplierId: z.union([z.string().uuid(), z.literal(''), z.null()]).optional().transform(value => value === '' ? null : value),
  category: z.string().trim().min(1).max(80).optional(),
  type: z.enum(['live_fish','equipment','accessory','food','medicine','consumable','service','non_stock']).optional(),
  retailPrice: currencyValue.optional(),
  wholesalePrice: z.union([currencyValue, z.literal(''), z.null()]).optional().transform(value => value === '' ? null : value),
  minimumStock: quantityValue.optional(),
  active: z.boolean().optional()
}).strict().refine(value => Object.keys(value).length > 0, 'At least one editable field is required.');

export const productUpdateCommandSchema = z.object({
  eventId: z.string().uuid(),
  expectedRevision: z.number().int().positive(),
  changes: productUpdateSchema
}).strict();
