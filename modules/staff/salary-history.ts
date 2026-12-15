import type { Document, Filter } from 'mongodb';
import type { PayBasis, StaffDivision } from '@/lib/validation/staff';
import type { SalaryRecord } from './records';

export function salaryHistoryFilter(division?: StaffDivision, month?: string, employee?: string, range?: { from: string; to: string }): Filter<SalaryRecord> {
  return {
    ...(division && { divisionId: division }),
    ...(employee && { staffId: employee }),
    ...(range && { salaryDate: { $gte: range.from, $lte: range.to } }),
    ...(month && { $or: [
      { salaryMonth: month },
      { payBasis: { $exists: false }, salaryDate: { $gte: month + '-01', $lte: month + '-31' } }
    ] })
  };
}

export type LatestSalaryAmount = {
  _id: { staffId: string; payBasis: PayBasis };
  amount: SalaryRecord['amount'];
};

export function latestSalaryAmounts(division?: StaffDivision): Document[] {
  return [
    { $match: { ...(division && { divisionId: division }), payBasis: { $in: ['monthly', 'daily'] }, voided: { $exists: false } } },
    { $sort: { createdAt: -1, salaryDate: -1, _id: -1 } },
    { $group: { _id: { staffId: '$staffId', payBasis: '$payBasis' }, amount: { $first: '$amount' } } }
  ];
}
