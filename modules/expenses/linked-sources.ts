import { Decimal128, type Db, type Document } from 'mongodb';
import { money } from '@/lib/financial/decimal';
import type { ExpenseDivision } from '@/lib/validation/operating-expenses';
import { SERVICE_FUEL_COLLECTION, canReadServiceFuel } from '@/modules/service/fuel-expenses';

export type LinkedExpenseSource = {
  key: string; label: string; description: string; href: string;
  amount: string | null; count: number | null; excludedFromSubtotal: boolean;
};
type Filters = { from?: string; to?: string };
type Rollup = { amount: Decimal128; count: number };
const zero = Decimal128.fromString('0');

function day(value: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) throw new Error('Invalid expense date.');
  const utc = new Date(value + 'T00:00:00Z');
  if (!Number.isFinite(utc.getTime()) || utc.toISOString().slice(0, 10) !== value) throw new Error('Invalid expense date.');
  return new Date(value + 'T00:00:00+05:30');
}

function stringDateFilter(filters: Filters) {
  const { from, to } = filters;
  return { ...(from && { $gte: from }), ...(to && { $lte: to }) };
}

export function bookedDateFilter(filters: Filters) {
  const from = filters.from ? day(filters.from) : undefined;
  const to = filters.to ? day(filters.to) : undefined;
  if (from && to && from.getTime() > to.getTime()) throw new Error('Invalid expense date range.');
  return { ...(from && { $gte: from }), ...(to && { $lt: new Date(to.getTime() + 86_400_000) }) };
}

async function sum(database: Db, collection: string, match: Document, expression: string | Document) {
  const info = await database.collection(collection).aggregate<Rollup>(
    [{ $match: match }, { $group: { _id: null, amount: { $sum: expression }, count: { $sum: 1 } } }],
    { maxTimeMS: 5000 }
  ).next();
  return { amount: money(info?.amount?.toString() ?? '0').toFixed(2), count: info?.count ?? 0 };
}

function withQuery(path: string, query: Record<string, string | undefined>) {
  const search = new URLSearchParams(Object.entries(query).flatMap(([key, val]) => val ? [[key, val]] : []));
  return search.size ? path + '?' + search.toString() : path;
}

export async function readLinkedExpenseSources(database: Db, divisionId: ExpenseDivision, filters: Filters, viewerRole?: string): Promise<LinkedExpenseSource[]> {
  bookedDateFilter(filters);
  const dateText = stringDateFilter(filters);
  const dates = Boolean(filters.from || filters.to);
  const service = divisionId === 'aquarium-service';
  const [salary, fuel] = await Promise.all([
    sum(database, 'staff_salary_records', { divisionId, voided: { $exists: false }, ...(dates && { salaryDate: dateText }) },
      { $add: [{ $ifNull: ['$amount', zero] }, { $ifNull: ['$employerEpf', zero] }, { $ifNull: ['$employerEtf', zero] }] }),
    service ? sum(database, SERVICE_FUEL_COLLECTION, { divisionId, voided: { $exists: false }, ...(dates && { refuelDate: dateText }) }, '$amount') : null
  ]);
  const sources: LinkedExpenseSource[] = [
    { key: 'salary', label: 'Salary', href: withQuery('/dashboard/staff', { division: divisionId }),
      description: 'Gross salary plus recorded employer EPF/ETF, by salary date. Employee EPF is already in gross salary.',
      ...salary, excludedFromSubtotal: true }
  ];
  if (fuel) sources.push({ key: 'diesel', label: 'Diesel', href: !viewerRole || canReadServiceFuel(viewerRole) ? withQuery('/dashboard/service/fuel', filters) : '',
    description: 'Service vehicle fuel entries, by fill date. Existing Fuel log records are shown here without being entered again.',
    ...fuel, excludedFromSubtotal: true });
  return sources;
}
