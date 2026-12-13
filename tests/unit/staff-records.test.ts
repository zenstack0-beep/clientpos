import { describe, expect, it, vi } from 'vitest';
import { Decimal128, type Db } from 'mongodb';
import { staffCommandSchema, type StaffCommand } from '@/lib/validation/staff';
import { persistStaffCommand, type SalaryRecord, type StaffMember } from '@/modules/staff/records';

const employeeId = '4eb894ae-c3a1-4050-a97e-1f324360e5b1';
const salaryId = '52db1feb-23af-4816-8cd0-fb66a8fec671';
const secondId = '52db1feb-23af-4816-8cd0-fb66a8fec672';
const coverageDate = '2026-12-10';
const makeEmployee = (divisionId = 'aquarium-shop') => staffCommandSchema.parse({
  kind: 'employee', requestId: employeeId, name: 'Sample employee', divisionId, jobTitle: 'Assistant'
});
const salaryInput = {
  kind: 'salary', requestId: salaryId, staffId: employeeId, salaryDate: coverageDate, amount: '10000.01',
  payBasis: 'monthly', salaryMonth: '2026-12', reference: 'Sample only'
};
const makeSalary = (patch = {}) => staffCommandSchema.parse({ ...salaryInput, ...patch });
const daily = (patch = {}) => makeSalary({ payBasis: 'daily', salaryMonth: undefined, workDate: coverageDate, ...patch });

type Coverage = { _id: string; payBasis: string; workDates: string[] };
function memoryDatabase() {
  const staff = new Map<string, StaffMember>();
  const salaries = new Map<string, SalaryRecord>();
  const coverage = new Map<string, Coverage>();
  type Row = StaffMember | SalaryRecord | Coverage;
  let nextTransaction: Promise<unknown> = Promise.resolve();
  const session = {
    withTransaction<R>(callback: () => Promise<R>): Promise<R> {
      const next = nextTransaction.then(callback);
      nextTransaction = next.catch(() => {});
      return next;
    },
    endSession: vi.fn(async () => {})
  };
  const collection = vi.fn((name: string) => {
    if (name === 'divisions') return { findOne: vi.fn(async ({ id }: { id: string }) => id === 'aquarium-service' ? null : { id }) };
    const records: Map<string, Row> = name === 'staff_members' ? staff : name === 'staff_salary_coverage' ? coverage : salaries;
    return {
      findOne: vi.fn(async (filter: { _id?: string; staffId?: string; $or?: { salaryDate: { $gte: string; $lte: string } }[] }) => {
        if (filter._id) return records.get(filter._id) || null;
        return [...salaries.values()].find(salary => salary.staffId === filter.staffId && !salary.payBasis &&
          filter.$or?.some(term => salary.salaryDate >= term.salaryDate.$gte && salary.salaryDate <= term.salaryDate.$lte)) || null;
      }),
      insertOne: vi.fn(async (row: Row) => {
        if (records.has(row._id)) throw Object.assign(new Error('Duplicate'), { code: 11000 });
        records.set(row._id, row);
      }),
      updateOne: vi.fn(async ({ _id }: { _id: string }, operation: { $addToSet: { workDates: string } }) => {
        coverage.get(_id)?.workDates.push(operation.$addToSet.workDates);
      })
    };
  });
  return { database: { collection, client: { startSession: () => session } } as unknown as Db, staff, salaries, coverage, collection };
}

describe('staff and manual salary recording', () => {
  it('validates required payroll coverage and rejects a salary division override', () => {
    for (const patch of [
      { divisionId: 'aquarium-service' }, { salaryDate: '2026-02-30' }, { staffId: 'another record' },
      { amount: '0.00' }, { amount: '-500.00' }, { amount: '3.432' }, { amount: '1e3' },
      { employerEtf: '-1' }, { salaryMonth: '2026-13' }, { salaryMonth: undefined },
      { workDate: coverageDate }, { payBasis: 'daily' }, { payBasis: 'daily', salaryMonth: undefined }
    ]) {
      expect(staffCommandSchema.safeParse({ ...salaryInput, ...patch }).success, JSON.stringify(patch)).toBe(false);
    }
  });

  it('records Shop monthly with optional exact contributions and validates employee deduction', async () => {
    const { database, salaries } = memoryDatabase();
    await persistStaffCommand(database, 'actor-a', makeEmployee());
    await expect(persistStaffCommand(database, 'actor-a', daily())).rejects.toMatchObject({ code: 'INVALID_PAY_BASIS' });
    await expect(persistStaffCommand(database, 'actor-a', makeSalary({ employeeEpf: '10000.02' }))).rejects.toMatchObject({ code: 'EPF_ABOVE_GROSS' });
    await persistStaffCommand(database, 'actor-a', makeSalary({ employeeEpf: '', employerEpf: '1200.09', employerEtf: '0' }));
    const salary = salaries.get(salaryId);
    expect(salary).toMatchObject({ staffName: 'Sample employee', divisionId: 'aquarium-shop', payBasis: 'monthly', salaryMonth: '2026-12' });
    expect(salary?.amount.toString()).toBe('10000.01');
    expect(salary?.employeeEpf).toBeUndefined();
    expect(salary?.employerEpf?.toString()).toBe('1200.09');
    expect(salary?.employerEtf?.toString()).toBe('0.00');
  });

  it('supports distinct Farm workdays, but prevents duplicate workdays and monthly overlap', async () => {
    const { database, salaries } = memoryDatabase();
    await persistStaffCommand(database, 'actor-a', makeEmployee('fish-farm'));
    await expect(persistStaffCommand(database, 'actor-a', daily({ employerEtf: '0' }))).rejects.toMatchObject({ code: 'CONTRIBUTIONS_NOT_ALLOWED' });
    await persistStaffCommand(database, 'actor-a', daily());
    await expect(persistStaffCommand(database, 'actor-a', daily({ requestId: secondId }))).rejects.toMatchObject({ code: 'SALARY_PERIOD_CONFLICT' });
    await expect(persistStaffCommand(database, 'actor-a', makeSalary({ requestId: secondId }))).rejects.toMatchObject({ code: 'SALARY_PERIOD_CONFLICT' });
    await persistStaffCommand(database, 'actor-a', daily({ requestId: secondId, workDate: '2026-12-11' }));
    expect(salaries.get(secondId)).toMatchObject({ divisionId: 'fish-farm', payBasis: 'daily', salaryMonth: '2026-12', workDate: '2026-12-11' });
  });

  it('accepts monthly Farm and daily Service only without contributions', async () => {
    const { database, staff, salaries } = memoryDatabase();
    await persistStaffCommand(database, 'actor-a', makeEmployee('fish-farm'));
    await persistStaffCommand(database, 'actor-a', makeSalary());
    expect(salaries.get(salaryId)?.divisionId).toBe('fish-farm');
    staff.set(employeeId, { ...staff.get(employeeId)!, divisionId: 'aquarium-service' });
    await expect(persistStaffCommand(database, 'actor-a', makeSalary({ requestId: secondId }))).rejects.toMatchObject({ code: 'INVALID_PAY_BASIS' });
    await expect(persistStaffCommand(database, 'actor-a', daily({ requestId: secondId, workDate: '2027-01-10', employeeEpf: '3' }))).rejects.toMatchObject({ code: 'CONTRIBUTIONS_NOT_ALLOWED' });
    await persistStaffCommand(database, 'actor-a', daily({ requestId: secondId, workDate: '2027-01-10', salaryDate: '2027-01-11' }));
    expect(salaries.get(secondId)).toMatchObject({ divisionId: 'aquarium-service', salaryMonth: '2027-01', workDate: '2027-01-10' });
  });

  it('is safe to retry the same request, including simultaneous duplicate requests', async () => {
    const { database, salaries } = memoryDatabase();
    await persistStaffCommand(database, 'actor-a', makeEmployee());
    const cmd = makeSalary();
    const saves = await Promise.all([persistStaffCommand(database, 'actor-a', cmd), persistStaffCommand(database, 'actor-a', cmd)]);
    expect(saves.map(value => value.replayed).sort()).toEqual([false, true]);
    expect(salaries.size).toBe(1);
    await expect(persistStaffCommand(database, 'actor-b', cmd)).rejects.toMatchObject({ code: 'REQUEST_CONFLICT' });
    await expect(persistStaffCommand(database, 'actor-a', { ...cmd, amount: '21' } as StaffCommand)).rejects.toMatchObject({ code: 'REQUEST_CONFLICT' });
  });

  it('does not overwrite historical salary or count a possible legacy overlap', async () => {
    const { database, salaries } = memoryDatabase();
    await persistStaffCommand(database, 'actor-a', makeEmployee('fish-farm'));
    const legacyAmount = Decimal128.fromString('1000.00');
    salaries.set(secondId, {
      _id: secondId, staffId: employeeId, staffName: 'Legacy employee', divisionId: 'fish-farm', salaryDate: '2026-12-09',
      amount: legacyAmount, employerEpf: legacyAmount, reference: '', recordedBy: 'legacy', requestHash: 'legacy', createdAt: new Date()
    });
    await expect(persistStaffCommand(database, 'actor-a', daily())).rejects.toMatchObject({ code: 'LEGACY_SALARY_REVIEW' });
    expect(salaries.size).toBe(1);
    expect(salaries.get(secondId)?.employerEpf).toBe(legacyAmount);
  });

  it('rejects unknown employees and unavailable divisions without creating records', async () => {
    const { database, staff, salaries } = memoryDatabase();
    await expect(persistStaffCommand(database, 'actor-a', makeSalary())).rejects.toMatchObject({ code: 'UNKNOWN_EMPLOYEE' });
    await expect(persistStaffCommand(database, 'actor-a', makeEmployee('aquarium-service'))).rejects.toMatchObject({ code: 'DIVISION_UNAVAILABLE' });
    expect(staff.size).toBe(0);
    expect(salaries.size).toBe(0);
  });
});
