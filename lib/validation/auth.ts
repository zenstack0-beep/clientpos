import { z } from 'zod';

export const usernameSchema = z.string().trim().toLowerCase().min(3).max(254).regex(/^[a-z0-9._+-]+(?:@[a-z0-9-]+(?:\.[a-z0-9-]+)+)?$/);
export const loginSchema = z.object({ username: usernameSchema, password: z.string().min(1).max(256) }).strict();
export const setupSchema = z.object({
  setupToken: z.string().min(32).max(256),
  businessName: z.string().trim().min(2).max(120),
  ownerName: z.string().trim().min(2).max(120),
  username: usernameSchema,
  password: z.string().min(12).max(256)
}).strict();
export const businessRoleSchema = z.enum(['owner', 'manager', 'cashier', 'farm_operator', 'service_technician', 'accountant']);
export const userCreateSchema = z.object({
  name: z.string().trim().min(2).max(120),
  username: usernameSchema,
  password: z.string().min(12).max(256),
  role: businessRoleSchema
}).strict();
export const userUpdateSchema = z.object({
  active: z.boolean().optional(),
  role: businessRoleSchema.optional()
}).strict().refine(value => value.active !== undefined || value.role !== undefined);
