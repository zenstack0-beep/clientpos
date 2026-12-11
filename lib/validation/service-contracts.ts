import { z } from 'zod';

const uuid = z.string().uuid();
const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine(value => {
  const date = new Date(`${value}T00:00:00.000Z`);
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
}, 'Enter a valid calendar date.');
const fee = z.string().regex(/^\d{1,12}(?:\.\d{1,2})?$/).refine(value => Number.isFinite(Number(value)) && Number(value) > 0, 'Fee must be greater than zero.');
const billingFrequency = z.enum(['monthly', 'quarterly', 'annually']);
const serviceFrequency = z.enum(['weekly', 'fortnightly', 'monthly', 'quarterly']);

export const serviceLocationCreateSchema = z.object({
  locationId: uuid,
  eventId: uuid,
  customerId: uuid,
  name: z.string().trim().min(2).max(100),
  address: z.string().trim().min(4).max(500),
  contactName: z.string().trim().max(120).default(''),
  contactPhone: z.string().trim().max(40).default(''),
  accessNotes: z.string().trim().max(500).default('')
}).strict();

export const serviceLocationUpdateSchema = z.object({
  locationId: uuid,
  eventId: uuid,
  expectedRevision: z.number().int().positive(),
  name: z.string().trim().min(2).max(100).optional(),
  address: z.string().trim().min(4).max(500).optional(),
  contactName: z.string().trim().max(120).optional(),
  contactPhone: z.string().trim().max(40).optional(),
  accessNotes: z.string().trim().max(500).optional(),
  active: z.boolean().optional()
}).strict().refine(value => Object.keys(value).some(key => !['locationId', 'eventId', 'expectedRevision'].includes(key)), {
  message: 'At least one service-location change is required.'
});

export const serviceContractCreateSchema = z.object({
  contractId: uuid,
  eventId: uuid,
  divisionId: z.literal('aquarium-service'),
  customerId: uuid,
  serviceLocationId: uuid,
  monthlyFee: fee,
  billingFrequency,
  billingDay: z.number().int().min(1).max(31),
  startDate: isoDate,
  endDate: isoDate.optional(),
  serviceFrequency,
  assignedEmployeeId: uuid.optional(),
  paymentTerms: z.string().trim().min(2).max(120).default('Due on receipt')
}).strict().refine(value => !value.endDate || value.endDate >= value.startDate, {
  message: 'Contract end date must be on or after the start date.', path: ['endDate']
});

const commandBase = {
  contractId: uuid,
  eventId: uuid,
  expectedRevision: z.number().int().positive()
};

const update = z.object({
  action: z.literal('update'), ...commandBase,
  monthlyFee: fee.optional(),
  billingFrequency: billingFrequency.optional(),
  billingDay: z.number().int().min(1).max(31).optional(),
  startDate: isoDate.optional(),
  endDate: isoDate.nullable().optional(),
  serviceFrequency: serviceFrequency.optional(),
  assignedEmployeeId: uuid.nullable().optional(),
  paymentTerms: z.string().trim().min(2).max(120).optional()
}).strict().refine(value => Object.keys(value).some(key => !['action', 'contractId', 'eventId', 'expectedRevision'].includes(key)), {
  message: 'At least one contract change is required.'
});

const suspend = z.object({ action: z.literal('suspend'), ...commandBase, reason: z.string().trim().min(3).max(300) }).strict();
const resume = z.object({ action: z.literal('resume'), ...commandBase, reason: z.string().trim().min(3).max(300).optional() }).strict();
const renew = z.object({ action: z.literal('renew'), ...commandBase, newEndDate: isoDate, monthlyFee: fee.optional(), reason: z.string().trim().max(300).default('') }).strict();
const cancel = z.object({ action: z.literal('cancel'), ...commandBase, reason: z.string().trim().min(3).max(300) }).strict();

export const serviceContractCommandSchema = z.discriminatedUnion('action', [update, suspend, resume, renew, cancel]);

export type ServiceLocationCreate = z.infer<typeof serviceLocationCreateSchema>;
export type ServiceLocationUpdate = z.infer<typeof serviceLocationUpdateSchema>;
export type ServiceContractCreate = z.infer<typeof serviceContractCreateSchema>;
export type ServiceContractCommand = z.infer<typeof serviceContractCommandSchema>;
