import Decimal from 'decimal.js';
import type { DivisionPerformance } from './division-performance';

export function displayedDivisionFinance(totals: Pick<DivisionPerformance, 'income' | 'expenses' | 'dashboardExpenses'>) {
  const expenses = totals.dashboardExpenses ?? totals.expenses;
  const raw = new Decimal(totals.income).minus(expenses);
  return { expenses, result: raw.toFixed(2), isLoss: raw.lt(0), dashboardBasis: totals.dashboardExpenses !== undefined };
}
