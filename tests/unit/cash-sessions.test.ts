import { describe, expect, it } from 'vitest';
import { Decimal128 } from 'mongodb';
import { cashEntryJournalLines, cashVarianceJournalLines, expectedCash, sameCashSessionDevice } from '../../modules/accounting/cash-sessions';
import { validateBalancedEntry } from '../../modules/accounting/journal';

describe('cash register accounting', () => {
  it('binds a cash session to its registered browser', () => {
    expect(sameCashSessionDevice('browser-a', 'browser-a')).toBe(true);
    expect(sameCashSessionDevice('browser-a', 'browser-b')).toBe(false);
    expect(sameCashSessionDevice(undefined, 'browser-a')).toBe(false);
  });

  it('calculates the expected drawer with decimal-safe money values', () => {
    expect(expectedCash({
      openingCash: Decimal128.fromString('100.00'),
      cashSales: Decimal128.fromString('29.99'),
      cashReceipts: Decimal128.fromString('7.25'),
      cashPayments: Decimal128.fromString('3.10'),
      cashRefunds: Decimal128.fromString('5.00'),
      cashPurchaseRefunds: Decimal128.fromString('4.35'),
      cashIn: Decimal128.fromString('20.01'),
      cashOut: Decimal128.fromString('10.00'),
      cashExpenses: Decimal128.fromString('5.50')
    })).toBe('138.00');
  });

  it.each([
    ['cash_in', 'account-1000', 'account-1010'],
    ['cash_out', 'account-1010', 'account-1000'],
    ['expense', 'account-6000', 'account-1000']
  ] as const)('posts a balanced %s entry to the correct accounts', (kind, debitAccount, creditAccount) => {
    const lines = cashEntryJournalLines(kind, '12.34', 'aquarium-shop', 'Petty supplies');
    expect(lines.map(line => line.accountId)).toEqual([debitAccount, creditAccount]);
    expect(validateBalancedEntry(lines)).toHaveLength(2);
  });

  it('posts an approved cash shortage or overage to separate accounts', () => {
    expect(cashVarianceJournalLines('-2.25', 'aquarium-shop').map(line => line.accountId)).toEqual(['account-6200', 'account-1000']);
    expect(cashVarianceJournalLines('3.10', 'aquarium-shop').map(line => line.accountId)).toEqual(['account-1000', 'account-4300']);
    expect(cashVarianceJournalLines('0.00', 'aquarium-shop')).toEqual([]);
  });
});
