import { z } from 'zod';

const positiveQuantity = z.string().trim().regex(/^\d{1,12}(?:\.\d{1,3})?$/)
  .refine(value => Number.isFinite(Number(value)) && Number(value) > 0);

export const serviceMaterialUsageSchema = z.enum(['replaced_part', 'feed', 'other']);
export type ServiceMaterialUsage = z.infer<typeof serviceMaterialUsageSchema>;
export const serviceMaterialUsageLabels: Record<ServiceMaterialUsage, string> = {
  replaced_part: 'Replaced part',
  feed: 'Feed',
  other: 'Other material'
};

export const serviceMaterialIssueSchema = z.object({
  issueId: z.string().uuid(),
  jobId: z.string().uuid(),
  divisionId: z.literal('aquarium-service'),
  productId: z.string().uuid(),
  quantity: positiveQuantity,
  usageKind: serviceMaterialUsageSchema.optional(),
  occurredAt: z.string().datetime().optional(),
  originMode: z.enum(['online', 'offline']).default('online')
}).strict();

export type ServiceMaterialIssueCommand = z.infer<typeof serviceMaterialIssueSchema>;
