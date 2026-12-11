import { describe, expect, it } from 'vitest';
import { businessDateRange, dailyCashSessionTotals, expectedSessionCash } from '../../modules/accounting/cash-session-report';

describe('daily cash session report', () => {
  it('uses the Asia/Colombo business-day boundary', () => {
    const range = businessDateRange('2026-12-10');
    expect(range?.start.toISOString()).toBe('2026-12-09T18:30:00.000Z');
    expect(range?.end.toISOString()).toBe('2026-12-10T18:30:00.000Z');
  });

  it('rejects invalid business dates', () => {
    expect(businessDateRange('2026-02-29')).toBeNull();
    expect(businessDateRange('10-12-2026')).toBeNull();
  });

  it('calculates close totals with decimal-safe session balances', () => {
    expect(expectedSessionCash({
      status: 'review_required', openingCash: '100.00', cashSales: '29.99', cashReceipts: '7.25', cashPayments: '3.10',
      cashRefunds: '5.00', cashPurchaseRefunds: '4.35', cashIn: '20.01', cashOut: '10.00', cashExpenses: '5.50'
    })).toBe('138.00');
    expect(dailyCashSessionTotals([
      { status: 'closed', openingCash: '50.00', expectedCash: '80.00', countedCash: '80.00', variance: '0.00' },
      { status: 'review_required', openingCash: '100.00', cashSales: '29.99', cashReceipts: '7.25', cashPayments: '3.10', cashRefunds: '5.00', cashPurchaseRefunds: '4.35', cashIn: '20.01', cashOut: '10.00', cashExpenses: '5.50', countedCash: '137.99', variance: '-0.01' }
    ])).toEqual({ sessionCount: 2, awaitingReviewCount: 1, expectedCash: '218.00', countedCash: '217.99', variance: '-0.01' });
  });
});
