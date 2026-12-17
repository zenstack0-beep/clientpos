import type { Db, Document } from 'mongodb';
import { Decimal128 } from 'mongodb';
import { money } from '@/lib/financial/decimal';
import { readStockCosts } from '@/modules/expenses/stock-costs';
import { readExpenseCategories } from '@/modules/expenses/categories';
import type { ExpenseDivision } from '@/lib/validation/operating-expenses';
import { OPERATING_EXPENSES_COLLECTION } from '@/modules/expenses/operating-expenses';
import { SERVICE_FUEL_COLLECTION } from '@/modules/service/fuel-expenses';

const accounts = {
  sales: 'account-4000', returns: 'account-4100', otherIncome: ['account-4200', 'account-4300'],
  directCost: 'account-5000', drawerExpense: 'account-6000', otherCost: ['account-5200', 'account-6100', 'account-6200']
} as const;
const accountIds = [accounts.sales, accounts.returns, ...accounts.otherIncome, accounts.directCost, accounts.drawerExpense, ...accounts.otherCost];
const decimalZero = Decimal128.fromString('0');
type Totals = { _id: string | null; amount: Decimal128 };
type DateBounds = { range: { from: string; to: string }; start: Date; endExclusive: Date };
export type DivisionPerformance = {
  grossSales: string; salesReturns: string; otherIncome: string; income: string; directCosts: string; salary: string;
  manualExpenses: string; drawerExpenses: string; diesel: string; otherCosts: string; expenses: string; profit: string;
  dashboardExpenses?: string;
  stockCosts?: { purchase: string; incoming: string; outgoing: string; received: string } | null;
  manualCategories: Array<{ id: string; label: string; amount: string }>;
};

export async function readDivisionPerformance(database: Db, divisionId: ExpenseDivision, dates: DateBounds): Promise<DivisionPerformance> {
  const within = { $gte: dates.range.from, $lte: dates.range.to };
  const ledger = database.collection('journal_entries').aggregate<Totals>([
    { $match: { occurredAt: { $gte: dates.start, $lt: dates.endExclusive }, $or: [{ divisionId }, { 'lines.divisionId': divisionId }] } },
    { $unwind: '$lines' },
    { $match: { 'lines.accountId': { $in: accountIds }, $expr: { $eq: [{ $ifNull: ['$lines.divisionId', '$divisionId'] }, divisionId] } } },
    { $group: { _id: '$lines.accountId', amount: { $sum: { $subtract: [{ $ifNull: ['$lines.debit', decimalZero] }, { $ifNull: ['$lines.credit', decimalZero] }] } } } }
  ], { maxTimeMS: 7_000 }).toArray();
  function aggregate(collection: string, match: Document, expression: string | Document, group: string | null = null) {
    return database.collection(collection).aggregate<Totals>([
      { $match: { divisionId, ...match, voided: { $exists: false } } }, { $group: { _id: group, amount: { $sum: expression } } }
    ], { maxTimeMS: 5_000 }).toArray();
  }
  const [journal, payroll, manual, fuel, options, stock] = await Promise.all([
    ledger,
    aggregate('staff_salary_records', { salaryDate: within }, { $add: ['$amount', { $ifNull: ['$employerEpf', decimalZero] }, { $ifNull: ['$employerEtf', decimalZero] }] }),
    aggregate(OPERATING_EXPENSES_COLLECTION, { expenseDate: within }, '$amount', '$categoryId'),
    divisionId === 'aquarium-service' ? aggregate(SERVICE_FUEL_COLLECTION, { refuelDate: within }, '$amount') : Promise.resolve([]),
    readExpenseCategories(database, divisionId),
    readStockCosts(database, divisionId, dates.range, 1, 0).catch(() => null)
  ]);
  const fromAccount = (id: string) => money(journal.find(row => row._id === id)?.amount.toString() ?? '0');
  const combineAccounts = (ids: readonly string[]) => ids.reduce((sum, id) => sum.plus(fromAccount(id)), money('0'));
  const grossSales = fromAccount(accounts.sales).negated(), salesReturns = fromAccount(accounts.returns);
  const otherIncome = combineAccounts(accounts.otherIncome).negated(), income = grossSales.minus(salesReturns).plus(otherIncome);
  const directCosts = fromAccount(accounts.directCost);
  const salary = money(payroll[0]?.amount.toString() ?? '0');
  const manualExpenses = manual.reduce((sum, row) => sum.plus(row.amount.toString()), money('0'));
  const drawerExpenses = fromAccount(accounts.drawerExpense), diesel = money(fuel[0]?.amount.toString() ?? '0');
  const otherCosts = combineAccounts(accounts.otherCost);
  const expenses = directCosts.plus(salary).plus(manualExpenses).plus(drawerExpenses).plus(diesel).plus(otherCosts);
  return {
    grossSales: grossSales.toFixed(2), salesReturns: salesReturns.toFixed(2), otherIncome: otherIncome.toFixed(2), income: income.toFixed(2),
    directCosts: directCosts.toFixed(2), salary: salary.toFixed(2), manualExpenses: manualExpenses.toFixed(2),
    drawerExpenses: drawerExpenses.toFixed(2), diesel: diesel.toFixed(2), otherCosts: otherCosts.toFixed(2),
    expenses: expenses.toFixed(2), profit: income.minus(expenses).toFixed(2),
    // The dashboard uses received stock cost instead of sold/consumed stock
    // cost. Transfers reassign cost; they don't create an additional expense.
    dashboardExpenses: stock ? expenses.minus(directCosts).plus(stock.totals.purchase).plus(stock.totals.incoming).minus(stock.totals.outgoing).toFixed(2) : undefined,
    stockCosts: stock ? { ...stock.totals, received: money(stock.totals.purchase).plus(stock.totals.incoming).toFixed(2) } : null,
    manualCategories: manual.map(row => ({ id: String(row._id ?? 'other'), label: options.categories.find(category => category.id === row._id)?.label || 'Other expenses', amount: money(row.amount.toString()).toFixed(2) })).sort((a, b) => a.label.localeCompare(b.label))
  };
}
