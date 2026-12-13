import { z } from 'zod';

export const staffDivisions = [
  { id: 'aquarium-shop', name: 'Aquarium Shop' },
  { id: 'fish-farm', name: 'Fish Farm' },
  { id: 'aquarium-service', name: 'Aquarium Service' }
] as const;

export const staffDivisionSchema = z.enum(['aquarium-shop', 'fish-farm', 'aquarium-service']);
export type StaffDivision = z.infer<typeof staffDivisionSchema>;
export const payBasisSchema = z.enum(['monthly', 'daily']);
export type PayBasis = z.infer<typeof payBasisSchema>;

export const allowedPayBases: Record<StaffDivision, readonly PayBasis[]> = {
  'aquarium-shop': ['monthly'],
  'fish-farm': ['monthly', 'daily'],
  'aquarium-service': ['daily']
};

export const salaryMonthSchema = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/);

export const staffDateSchema = z.iso.date().refine(value => {
  const date = new Date(value + 'T00:00:00.000Z');
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
});

const staffMoneySchema = z.string().trim().regex(/^\d{1,9}(?:\.\d{1,2})?$/);
const contribution = z.union([staffMoneySchema, z.literal('')]).optional().transform(value => value || undefined);

export const createStaffSchema = z.object({
  kind: z.literal('employee'),
  requestId: z.uuid(),
  divisionId: staffDivisionSchema,
  name: z.string().trim().min(1).max(100),
  jobTitle: z.string().trim().max(100).optional().default('')
}).strict();

export const recordSalarySchema = z.object({
  kind: z.literal('salary'),
  requestId: z.uuid(),
  staffId: z.uuid(),
  salaryDate: staffDateSchema,
  payBasis: payBasisSchema,
  salaryMonth: salaryMonthSchema.optional(),
  workDate: staffDateSchema.optional(),
  amount: staffMoneySchema.refine(value => /[1-9]/.test(value), 'Enter a positive salary amount.'),
  employeeEpf: contribution,
  employerEpf: contribution,
  employerEtf: contribution,
  reference: z.string().trim().max(120).optional().default('')
}).strict().superRefine((input, ctx) => {
  if (input.payBasis === 'monthly' && (!input.salaryMonth || input.workDate)) {
    ctx.addIssue({ code: 'custom', path: ['salaryMonth'], message: 'Select a salary month for monthly payroll.' });
  }
  if (input.payBasis === 'daily' && (!input.workDate || input.salaryMonth)) {
    ctx.addIssue({ code: 'custom', path: ['workDate'], message: 'Select one work date for daily payroll.' });
  }
});

export const staffCommandSchema = z.discriminatedUnion('kind', [createStaffSchema, recordSalarySchema]);
export type StaffCommand = z.infer<typeof staffCommandSchema>;
