import { createHash } from 'node:crypto';
import { Decimal128, type Db } from 'mongodb';
import { money } from '@/lib/financial/decimal';
import { allowedPayBases, type PayBasis, type StaffCommand, type StaffDivision } from '@/lib/validation/staff';

export type StaffMember = {
  _id: string;
  name: string;
  divisionId: StaffDivision;
  jobTitle: string;
  requestHash: string;
  recordedBy: string;
  createdAt: Date;
};

export type SalaryRecord = {
  _id: string;
  staffId: string;
  staffName: string;
  divisionId: StaffDivision;
  salaryDate: string;
  /** Optional for historical records created before payroll coverage was recorded. */
  payBasis?: PayBasis;
  salaryMonth?: string;
  workDate?: string;
  amount: Decimal128;
  employeeEpf?: Decimal128;
  employerEpf?: Decimal128;
  employerEtf?: Decimal128;
  reference: string;
  voided?: { reason: string; by: string; byName: string; at: Date };
  requestHash: string;
  recordedBy: string;
  createdAt: Date;
};

type SalaryCoverage = { _id: string; payBasis: PayBasis; workDates: string[] };

const asMoney = (value: string) => Decimal128.fromString(money(value).toFixed(2));

export class StaffRecordError extends Error {
  constructor(readonly code: 'UNKNOWN_EMPLOYEE' | 'REQUEST_CONFLICT' | 'DIVISION_UNAVAILABLE' | 'INVALID_PAY_BASIS' | 'CONTRIBUTIONS_NOT_ALLOWED' | 'EPF_ABOVE_GROSS' | 'SALARY_PERIOD_CONFLICT' | 'LEGACY_SALARY_REVIEW') {
    super(code);
    this.name = 'StaffRecordError';
  }
}

function duplicateKey(error: unknown) {
  return typeof error === 'object' && error !== null && 'code' in error && error.code === 11000;
}

function checkReplay(stored: { recordedBy: string; requestHash: string }, actorId: string, requestHash: string) {
  if (stored.recordedBy !== actorId || stored.requestHash !== requestHash) throw new StaffRecordError('REQUEST_CONFLICT');
  return { replayed: true };
}

export async function persistStaffCommand(database: Db, actorId: string, command: StaffCommand) {
  const employeeRecords = database.collection<StaffMember>('staff_members');
  const requestHash = createHash('sha256').update(JSON.stringify(command)).digest('hex');
  const createdAt = new Date();
  if (command.kind === 'employee') {
    const existing = await employeeRecords.findOne({ _id: command.requestId });
    if (existing) return checkReplay(existing, actorId, requestHash);
    const division = await database.collection('divisions').findOne({ id: command.divisionId, active: true }, { projection: { id: 1 } });
    if (!division) throw new StaffRecordError('DIVISION_UNAVAILABLE');
    try {
      await employeeRecords.insertOne({
        _id: command.requestId, name: command.name, divisionId: command.divisionId, jobTitle: command.jobTitle,
        recordedBy: actorId, requestHash, createdAt
      });
      return { replayed: false };
    } catch (error) {
      if (!duplicateKey(error)) throw error;
      const concurrent = await employeeRecords.findOne({ _id: command.requestId });
      if (!concurrent) throw error;
      return checkReplay(concurrent, actorId, requestHash);
    }
  }
  const salaryRecords = database.collection<SalaryRecord>('staff_salary_records');
  const coverageRecords = database.collection<SalaryCoverage>('staff_salary_coverage');
  const existing = await salaryRecords.findOne({ _id: command.requestId });
  if (existing) return checkReplay(existing, actorId, requestHash);
  const staff = await employeeRecords.findOne({ _id: command.staffId });
  if (!staff) throw new StaffRecordError('UNKNOWN_EMPLOYEE');
  if (!allowedPayBases[staff.divisionId]?.includes(command.payBasis)) throw new StaffRecordError('INVALID_PAY_BASIS');
  if (staff.divisionId !== 'aquarium-shop' && [command.employeeEpf, command.employerEpf, command.employerEtf].some(value => value !== undefined)) {
    throw new StaffRecordError('CONTRIBUTIONS_NOT_ALLOWED');
  }
  if (command.employeeEpf !== undefined && money(command.employeeEpf).greaterThan(money(command.amount))) {
    throw new StaffRecordError('EPF_ABOVE_GROSS');
  }
  const salaryMonth = command.workDate?.slice(0, 7) ?? command.salaryMonth;
  if (!salaryMonth) throw new StaffRecordError('INVALID_PAY_BASIS');
  const coverageId = staff._id + ':' + salaryMonth;
  const salary: SalaryRecord = {
    _id: command.requestId, staffId: staff._id, staffName: staff.name, divisionId: staff.divisionId,
    salaryDate: command.salaryDate, payBasis: command.payBasis, salaryMonth,
    ...(command.workDate && { workDate: command.workDate }),
    amount: asMoney(command.amount), reference: command.reference,
    ...(command.employeeEpf !== undefined && { employeeEpf: asMoney(command.employeeEpf) }),
    ...(command.employerEpf !== undefined && { employerEpf: asMoney(command.employerEpf) }),
    ...(command.employerEtf !== undefined && { employerEtf: asMoney(command.employerEtf) }),
    recordedBy: actorId, requestHash, createdAt
  };
  // Take coverage and append the salary atomically. Separate request IDs cannot
  // bypass coverage, even when monthly and daily writes arrive together.
  const session = database.client.startSession();
  try {
    for (let attempt = 0; ; attempt++) {
      try {
        return await session.withTransaction(async () => {
          const saved = await salaryRecords.findOne({ _id: command.requestId }, { session });
          if (saved) return checkReplay(saved, actorId, requestHash);
          const coverage = await coverageRecords.findOne({ _id: coverageId }, { session });
          if (coverage && (coverage.payBasis !== 'daily' || !command.workDate || coverage.workDates.includes(command.workDate))) {
            throw new StaffRecordError('SALARY_PERIOD_CONFLICT');
          }
          // Legacy payments have no coverage date; do not invent a basis or
          // replace them. Flag a possible conflict in either involved month.
          const months = [...new Set([salaryMonth, command.salaryDate.slice(0, 7)])];
          const legacy = await salaryRecords.findOne({
            staffId: staff._id, payBasis: { $exists: false }, voided: { $exists: false },
            $or: months.map(month => ({ salaryDate: { $gte: month + '-01', $lte: month + '-31' } }))
          }, { session, projection: { _id: 1 } });
          if (legacy) throw new StaffRecordError('LEGACY_SALARY_REVIEW');
          if (!coverage) {
            await coverageRecords.insertOne({ _id: coverageId, payBasis: command.payBasis, workDates: command.workDate ? [command.workDate] : [] }, { session });
          } else if (command.workDate) {
            await coverageRecords.updateOne({ _id: coverageId }, { $addToSet: { workDates: command.workDate } }, { session });
          }
          await salaryRecords.insertOne(salary, { session });
          return { replayed: false };
        });
      } catch (error) {
        if (!duplicateKey(error) || attempt >= 2) throw error;
        // A concurrent transaction inserted the unique coverage key first.
        // A fresh snapshot can now detect conflict or add a different work day.
      }
    }
  } finally {
    await session.endSession();
  }
}
