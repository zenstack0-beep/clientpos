import { describe, expect, it } from 'vitest';
import { activityNetChange, buildAccountStatement, type AccountActivityInput } from '../../modules/accounting/statements';

const time = '2026-12-01T08:00:00.000Z';
const entries: AccountActivityInput[] = [
  { id: 'receipt', occurredAt: '2026-12-03T08:00:00.000Z', createdAt: time, reference: 'R-1', description: 'Receipt', direction: 'decrease', amount: '60.00' },
  { id: 'paid', occurredAt: time, createdAt: time, reference: 'S-1', description: 'Paid at sale', direction: 'decrease', amount: '40.00', order: 1 },
  { id: 'sale', occurredAt: time, createdAt: time, reference: 'S-1', description: 'Sale', direction: 'increase', amount: '100.00' }
];

describe('account statement balances', () => {
  it('sorts entries, applies opening balances, and keeps decimal currency exact', () => {
    const result = buildAccountStatement(entries, '-10.00');
    expect(result.rows.map(row => row.id)).toEqual(['sale', 'paid', 'receipt']);
    expect(result.rows.map(row => row.balance)).toEqual(['90.00', '50.00', '-10.00']);
    expect(result.closingBalance).toBe('-10.00');
    expect(activityNetChange(entries)).toBe('0.00');
  });

  it('rejects negative activity amounts', () => {
    expect(() => buildAccountStatement([{ ...entries[0], amount: '-0.01' }], '0.00')).toThrow('must not be negative');
  });
});
