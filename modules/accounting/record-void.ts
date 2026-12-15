import type { ClientSession, Db } from 'mongodb';
import { z } from 'zod';
import { hasPermission } from '@/lib/auth/permissions';
import { staffDivisions } from '@/lib/validation/staff';
import { canRecordOperatingExpenses, OPERATING_EXPENSES_COLLECTION } from '@/modules/expenses/operating-expenses';
import { canRecordServiceFuel, SERVICE_FUEL_COLLECTION } from '@/modules/service/fuel-expenses';

export const voidFinancialRecordSchema = z.strictObject({
  kind: z.enum(['expense', 'salary', 'diesel']),
  id: z.uuid(),
  reason: z.string().trim().min(1).max(300)
});

export type FinancialRecordKind = z.infer<typeof voidFinancialRecordSchema>['kind'];
type VoidAudit = { reason: string; by: string; byName: string; at: Date };
type CorrectableRecord = {
  _id: string; divisionId: string; voided?: VoidAudit;
  staffId?: string; salaryMonth?: string; payBasis?: 'monthly' | 'daily'; workDate?: string;
};
type Coverage = { _id: string; payBasis: 'monthly' | 'daily'; workDates: string[] };
type Actor = { role: string; id: string; name: string };
const collections: Record<FinancialRecordKind, string> = { expense: OPERATING_EXPENSES_COLLECTION, salary: 'staff_salary_records', diesel: SERVICE_FUEL_COLLECTION };

export class FinancialVoidError extends Error {
  constructor(readonly code: 'FORBIDDEN' | 'NOT_FOUND' | 'ALREADY_VOIDED' | 'COVERAGE_REVIEW') { super(code); }
}

export function canVoidFinancialRecord(kind: FinancialRecordKind, role: string) {
  if (kind === 'diesel') return canRecordServiceFuel(role);
  if (kind === 'expense') return canRecordOperatingExpenses(role);
  return hasPermission(role, 'accounting.read') && hasPermission(role, 'accounting.post');
}

/** Source-only records. Do not use this for posted journals, stock movements, or actual payments. */
export async function voidFinancialRecord(database: Db, actor: Actor, input: z.infer<typeof voidFinancialRecordSchema>) {
  const { kind, id, reason } = voidFinancialRecordSchema.parse(input);
  if (!canVoidFinancialRecord(kind, actor.role)) throw new FinancialVoidError('FORBIDDEN');
  const records = database.collection<CorrectableRecord>(collections[kind]);
  const divisions = kind === 'diesel' ? ['aquarium-service'] : staffDivisions.map(division => division.id);
  const audit = { reason, by: actor.id, byName: actor.name, at: new Date() };

  async function mark(session?: ClientSession) {
    const row = await records.findOne({ _id: id, divisionId: { $in: divisions } }, { session });
    if (!row) throw new FinancialVoidError('NOT_FOUND');
    if (row.voided) {
      if (row.voided.by === actor.id && row.voided.reason === reason) return { replayed: true };
      throw new FinancialVoidError('ALREADY_VOIDED');
    }
    const result = await records.updateOne({ _id: id, divisionId: row.divisionId, voided: { $exists: false } }, { $set: { voided: audit } }, { session });
    if (!result.matchedCount) {
      const concurrent = await records.findOne({ _id: id, divisionId: row.divisionId }, { session });
      if (concurrent?.voided?.by === actor.id && concurrent.voided.reason === reason) return { replayed: true };
      throw new FinancialVoidError('ALREADY_VOIDED');
    }
    if (kind === 'salary' && row.payBasis) {
      if (!row.staffId || !row.salaryMonth || (row.payBasis === 'daily' && !row.workDate)) throw new FinancialVoidError('COVERAGE_REVIEW');
      const coverage = database.collection<Coverage>('staff_salary_coverage');
      const key = row.staffId + ':' + row.salaryMonth;
      if (row.payBasis === 'monthly') {
        const released = await coverage.deleteOne({ _id: key, payBasis: 'monthly' }, { session });
        if (!released.deletedCount) throw new FinancialVoidError('COVERAGE_REVIEW');
      } else {
        const state = await coverage.findOne({ _id: key, payBasis: 'daily', workDates: row.workDate }, { session });
        if (!state) throw new FinancialVoidError('COVERAGE_REVIEW');
        if (state.workDates.length === 1) await coverage.deleteOne({ _id: key }, { session });
        else await coverage.updateOne({ _id: key }, { $pull: { workDates: row.workDate } }, { session });
      }
    }
    return { replayed: false };
  }
  if (kind !== 'salary') return mark();
  const session = database.client.startSession();
  try { return await session.withTransaction(() => mark(session)); }
  finally { await session.endSession(); }
}
