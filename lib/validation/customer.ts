import { z } from 'zod';

export const customerSchema = z.object({
  name: z.string().trim().min(1).max(120),
  phone: z.string().trim().max(40).optional().default(''),
  email: z.union([z.string().trim().email().max(254), z.literal('')]).optional().default(''),
  address: z.string().trim().max(500).optional().default(''),
  type: z.enum(['retail','wholesale']).default('retail'),
  creditLimit: z.string().regex(/^\d{1,12}(?:\.\d{1,2})?$/).default('0.00')
}).strict();

export const customerQuerySchema = z.object({ search: z.string().trim().max(100).optional() });

export const customerMutationSchema = z.discriminatedUnion('action', [
  z.object({ action: z.literal('edit'), revision: z.number().int().nonnegative(), customer: customerSchema.required() }).strict(),
  z.object({ action: z.enum(['archive', 'restore']), revision: z.number().int().nonnegative() }).strict()
]);

export function canManageCustomerAccounts(role: string): boolean {
  return role === 'owner' || role === 'manager';
}
