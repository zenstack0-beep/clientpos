import { randomUUID } from 'node:crypto';
import { Decimal128, MongoClient } from 'mongodb';
import { expect, it } from 'vitest';
import { canVoidFinancialRecord, voidFinancialRecord, voidFinancialRecordSchema } from '@/modules/accounting/record-void';
import { readDivisionPerformance } from '@/modules/dashboard/division-performance';
import { readLinkedExpenseSources } from '@/modules/expenses/linked-sources';
import { readManualExpenses } from '@/modules/expenses/operating-expenses';
import { readServiceFuelExpenses } from '@/modules/service/fuel-expenses';
import { persistStaffCommand } from '@/modules/staff/records';
import { staffCommandSchema } from '@/lib/validation/staff';

const actor = { id: 'qa-owner', name: 'QA Owner', role: 'owner' };
const day = '2026-12-14';
const port = Number(process.env.BW_DASHBOARD_PERFORMANCE_MONGO_PORT || 0);

it('requires a reason, rejects division override, and applies the existing posting permissions', () => {
  const command = { kind: 'expense', id: randomUUID(), reason: '   ' };
  expect(voidFinancialRecordSchema.safeParse(command).success).toBe(false);
  expect(voidFinancialRecordSchema.safeParse({ ...command, reason: 'Valid', divisionId: 'fish-farm' }).success).toBe(false);
  expect(canVoidFinancialRecord('salary', 'cashier')).toBe(false);
  expect(canVoidFinancialRecord('expense', 'accountant')).toBe(true);
  expect(canVoidFinancialRecord('diesel', 'accountant')).toBe(false);
  expect(canVoidFinancialRecord('diesel', 'manager')).toBe(true);
});

it.runIf(port > 0)('retains originals, releases only the voided salary day, and updates statement totals exactly once', async () => {
  const client = await MongoClient.connect('mongodb://127.0.0.1:' + port + '/?replicaSet=bwdashboard', { serverSelectionTimeoutMS: 5000 });
  const db = client.db('bw_void_qa_' + randomUUID().replaceAll('-', ''));
  const [expenseId, fuelId, staffId, salaryId, otherSalaryId, newSalaryId] = Array.from({ length: 6 }, () => randomUUID());
  const common = { amount: Decimal128.fromString('50.00'), reference: '', notes: '', recordedBy: 'QA Owner', createdAt: new Date() };
  const reason = 'Synthetic data-entry mistake';
  const service = 'aquarium-service' as const;
  const farm = 'fish-farm' as const;
  try {
    await db.collection('divisions').insertOne({ id: farm, active: true });
    await db.collection<{ _id: string } & Record<string, unknown>>('operating_expenses').insertOne({ _id: expenseId, ...common, divisionId: farm, expenseDate: day, categoryId: 'other', subcategoryId: '' });
    await db.collection<{ _id: string } & Record<string, unknown>>('service_fuel_expenses').insertOne({ _id: fuelId, ...common, divisionId: service, refuelDate: day, vehicle: 'Synthetic QA vehicle' });
    await persistStaffCommand(db, actor.id, staffCommandSchema.parse({ kind: 'employee', requestId: staffId, name: 'Synthetic employee', divisionId: farm, jobTitle: 'Assistant' }));
    const salary = (requestId: string, workDate: string, amount: string) => staffCommandSchema.parse({ kind: 'salary', requestId, staffId, payBasis: 'daily', workDate, salaryDate: day, amount, reference: '' });
    await persistStaffCommand(db, actor.id, salary(salaryId, day, '100'));
    await persistStaffCommand(db, actor.id, salary(otherSalaryId, '2026-12-13', '25'));
    await expect(voidFinancialRecord(db, { ...actor, role: 'cashier' }, { kind: 'expense', id: expenseId, reason })).rejects.toMatchObject({ code: 'FORBIDDEN' });
    await expect(voidFinancialRecord(db, actor, { kind: 'diesel', id: expenseId, reason })).rejects.toMatchObject({ code: 'NOT_FOUND' });
    const results = await Promise.all([
      voidFinancialRecord(db, actor, { kind: 'salary', id: salaryId, reason }),
      voidFinancialRecord(db, actor, { kind: 'salary', id: salaryId, reason })
    ]);
    expect(results.map(result => result.replayed).sort()).toEqual([false, true]);
    await persistStaffCommand(db, actor.id, salary(newSalaryId, day, '90'));
    await expect(persistStaffCommand(db, actor.id, salary(randomUUID(), '2026-12-13', '1'))).rejects.toMatchObject({ code: 'SALARY_PERIOD_CONFLICT' });
    await voidFinancialRecord(db, actor, { kind: 'expense', id: expenseId, reason });
    await voidFinancialRecord(db, actor, { kind: 'diesel', id: fuelId, reason });
    await expect(voidFinancialRecord(db, actor, { kind: 'expense', id: expenseId, reason: 'Another reason' })).rejects.toMatchObject({ code: 'ALREADY_VOIDED' });
    expect(await db.collection<{ _id: string } & Record<string, unknown>>('staff_salary_records').findOne({ _id: salaryId })).toMatchObject({ amount: Decimal128.fromString('100.00'), voided: { by: actor.id, reason } });
    expect(await readManualExpenses(db, actor.role, { division: farm, from: '', to: '', category: '' }, undefined)).toMatchObject({ activeCount: 0, amount: '0.00', rows: [{ id: expenseId, amount: '50.00', voided: { reason } }] });
    expect(await readServiceFuelExpenses(db, actor.role, { from: '', to: '', vehicle: '' }, undefined)).toMatchObject({ activeCount: 0, total: '0.00', rows: [{ id: fuelId, amount: '50.00', voided: { reason } }] });
    const bounds = { range: { from: day, to: day }, start: new Date(day + 'T00:00:00+05:30'), endExclusive: new Date('2026-12-15T00:00:00+05:30') };
    expect(await readDivisionPerformance(db, farm, bounds)).toMatchObject({ salary: '115.00', manualExpenses: '0.00', profit: '-115.00' });
    expect(await readDivisionPerformance(db, service, bounds)).toMatchObject({ diesel: '0.00' });
    expect(await readLinkedExpenseSources(db, farm, {})).toContainEqual(expect.objectContaining({ key: 'salary', amount: '115.00', count: 2 }));
    expect(await readLinkedExpenseSources(db, service, {})).toContainEqual(expect.objectContaining({ key: 'diesel', amount: '0.00', count: 0 }));
  } finally { await db.dropDatabase().finally(() => client.close()); }
}, 20000);
