import { z } from 'zod';

export const supplierSchema = z.object({
  name: z.string().trim().min(1).max(120),
  companyName: z.string().trim().max(160).default(''),
  phone: z.string().trim().max(40).default(''),
  email: z.union([z.string().trim().email().max(254), z.literal('')]).default(''),
  contact: z.string().trim().max(120).default(''),
  whatsapp: z.string().trim().max(40).default(''),
  terms: z.string().trim().max(160).default(''),
  address: z.string().trim().max(500).default(''),
  notes: z.string().trim().max(500).default('')
}).strict();

export const supplierQuerySchema = z.object({ search: z.string().trim().max(100).optional() });
