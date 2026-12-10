import { decimal, money } from '@/lib/financial/decimal';
import { calculateExpectedCash } from '@/lib/financial/cash-session';

export type CashSessionReportRow = {
  status: string;
  openingCash: string;
  cashSales?: string;
  cashReceipts?: string;
  cashPayments?: string;
  cashRefunds?: string;
  cashPurchaseRefunds?: string;
  cashIn?: string;
  cashOut?: string;
  cashExpenses?: string;
  expectedCash?: string;
  countedCash?: string;
  variance?: string;
};

export type CashSessionReportTotals = {
  sessionCount: number;
  awaitingReviewCount: number;
  expectedCash: string;
  countedCash: string;
  variance: string;
};

export function businessDateRange(date: string): { start: Date; end: Date } | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date);
  if (!match) return null;
  const utcMidnight = Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
  if (new Date(utcMidnight).toISOString().slice(0, 10) !== date) return null;
  const start = new Date(utcMidnight - (5 * 60 + 30) * 60_000);
  return { start, end: new Date(start.getTime() + 24 * 60 * 60_000) };
}

export function expectedSessionCash(row: CashSessionReportRow): string {
  if (row.expectedCash !== undefined) return money(row.expectedCash).toFixed(2);
  return calculateExpectedCash(row);
}

export function dailyCashSessionTotals(rows: CashSessionReportRow[]): CashSessionReportTotals {
  const totalExpected = rows.reduce((total, row) => total.plus(expectedSessionCash(row)), decimal('0'));
  const totalCounted = rows.reduce((total, row) => total.plus(row.countedCash || '0'), decimal('0'));
  const totalVariance = rows.reduce((total, row) => total.plus(row.variance ?? (row.countedCash === undefined ? '0' : money(decimal(row.countedCash).minus(expectedSessionCash(row))).toFixed(2))), decimal('0'));
  return {
    sessionCount: rows.length,
    awaitingReviewCount: rows.filter(row => row.status === 'review_required').length,
    expectedCash: money(totalExpected).toFixed(2),
    countedCash: money(totalCounted).toFixed(2),
    variance: money(totalVariance).toFixed(2)
  };
}
