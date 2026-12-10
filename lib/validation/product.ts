import { z } from 'zod';

const currencyValue = z.string().regex(/^\d{1,12}(?:\.\d{1,2})?$/, 'Enter a non-negative amount with up to two decimal places.');
const quantityValue = z.string().regex(/^\d{1,12}(?:\.\d{1,3})?$/, 'Enter a non-negative quantity with up to three decimal places.');

export const productSchema = z.object({
  name: z.string().trim().min(1).max(120),
  sku: z.string().trim().min(1).max(80).regex(/^[a-zA-Z0-9._-]+$/),
  barcode: z.string().trim().max(80).regex(/^[a-zA-Z0-9._-]*$/).optional().default(''),
  description: z.string().trim().max(1000).optional().default(''),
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
