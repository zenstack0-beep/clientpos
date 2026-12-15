import { describe, expect, it } from 'vitest';
import { latestSalaryAmounts, salaryHistoryFilter } from '@/modules/staff/salary-history';

describe('Staff salary history', () => {
  it('combines employee identity with division and period, retaining legacy date matching', () => {
    expect(salaryHistoryFilter('fish-farm', '2026-12', 'farm-employee')).toEqual({
      divisionId: 'fish-farm', staffId: 'farm-employee', $or: [
        { salaryMonth: '2026-12' },
        { payBasis: { $exists: false }, salaryDate: { $gte: '2026-12-01', $lte: '2026-12-31' } }
      ]
    });
    expect(salaryHistoryFilter(undefined, undefined, 'employee')).toEqual({ staffId: 'employee' });
    expect(salaryHistoryFilter()).toEqual({});
  });

  it('uses the same payment dates and division as the dashboard drill-down', () => {
    expect(salaryHistoryFilter('aquarium-service', undefined, undefined, { from: '2026-12-01', to: '2026-12-15' })).toEqual({
      divisionId: 'aquarium-service', salaryDate: { $gte: '2026-12-01', $lte: '2026-12-15' }
    });
  });

  it('selects the last saved gross for each employee and pay basis without mixing legacy rows', () => {
    expect(latestSalaryAmounts('fish-farm')).toEqual([
      { $match: { divisionId: 'fish-farm', payBasis: { $in: ['monthly', 'daily'] }, voided: { $exists: false } } },
      { $sort: { createdAt: -1, salaryDate: -1, _id: -1 } },
      { $group: { _id: { staffId: '$staffId', payBasis: '$payBasis' }, amount: { $first: '$amount' } } }
    ]);
  });
});
