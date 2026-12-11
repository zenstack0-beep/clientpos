import { z } from 'zod';

const uuid = z.string().uuid();
const jobStatus = z.enum(['pending', 'scheduled', 'assigned', 'in_progress', 'completed', 'cancelled']);
const checklistItem = z.object({ id: uuid, label: z.string().trim().min(1).max(120) }).strict();

export const serviceJobCreateSchema = z.object({
  action: z.literal('create'),
  jobId: uuid,
  eventId: uuid,
  divisionId: z.literal('aquarium-service'),
  customerId: uuid,
  serviceLocationId: uuid.optional(),
  serviceLocationName: z.string().trim().min(2).max(100),
  serviceAddress: z.string().trim().min(4).max(500),
  serviceType: z.string().trim().min(2).max(80),
  scheduledAt: z.string().datetime().optional(),
  assignedTechnicianId: uuid.optional(),
  description: z.string().trim().max(1200).default(''),
  checklist: z.array(checklistItem).max(20).default([]),
  occurredAt: z.string().datetime().optional(),
  originMode: z.enum(['online', 'offline']).default('online')
}).strict().refine(value => new Set(value.checklist.map(item => item.id)).size === value.checklist.length, {
  message: 'Checklist item IDs must be unique.', path: ['checklist']
});

export const serviceJobUpdateSchema = z.object({
  action: z.literal('update'),
  jobId: uuid,
  eventId: uuid,
  divisionId: z.literal('aquarium-service'),
  expectedRevision: z.number().int().positive(),
  status: jobStatus.optional(),
  scheduledAt: z.union([z.string().datetime(), z.null()]).optional(),
  assignedTechnicianId: z.union([uuid, z.null()]).optional(),
  completedChecklistIds: z.array(uuid).max(20).optional(),
  note: z.string().trim().min(2).max(500).optional(),
  customerAcknowledgementName: z.string().trim().min(2).max(120).optional(),
  occurredAt: z.string().datetime().optional(),
  originMode: z.enum(['online', 'offline']).default('online')
}).strict().refine(value => Object.keys(value).some(key => !['action', 'jobId', 'eventId', 'divisionId', 'expectedRevision', 'occurredAt', 'originMode'].includes(key)), {
  message: 'At least one job change is required.'
}).refine(value => !value.completedChecklistIds || new Set(value.completedChecklistIds).size === value.completedChecklistIds.length, {
  message: 'Completed checklist IDs must be unique.', path: ['completedChecklistIds']
}).refine(value => value.status !== 'cancelled' || Boolean(value.note), {
  message: 'A cancellation reason is required.', path: ['note']
}).refine(value => !value.customerAcknowledgementName || value.status === 'completed', {
  message: 'Customer acknowledgement can only be recorded when completing the job.', path: ['customerAcknowledgementName']
});

export const serviceJobCommandSchema = z.discriminatedUnion('action', [serviceJobCreateSchema, serviceJobUpdateSchema]);

export type ServiceJobCreate = z.infer<typeof serviceJobCreateSchema>;
export type ServiceJobUpdate = z.infer<typeof serviceJobUpdateSchema>;
export type ServiceJobCommand = z.infer<typeof serviceJobCommandSchema>;
export type ServiceJobStatus = z.infer<typeof jobStatus>;
