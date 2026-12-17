import Decimal from 'decimal.js';
import { money } from '@/lib/financial/decimal';

export type JournalLineInput = { accountId: string; debit: string; credit: string; divisionId?: string; locationId?: string; memo?: string };
export type JournalLine = JournalLineInput & { debit: string; credit: string };

export function validateBalancedEntry(lines: JournalLineInput[]): JournalLine[] {
  if (lines.length < 2) throw new Error('A journal entry requires at least two lines.');
  const normalized = lines.map(line => {
    if (!line.accountId.trim()) throw new Error('Every journal line requires an account.');
    const debit = money(line.debit), credit = money(line.credit);
    if (debit.isNegative() || credit.isNegative() || (debit.isZero() && credit.isZero()) || (!debit.isZero() && !credit.isZero())) throw new Error('Each journal line must have a positive debit or credit, not both.');
    return { ...line, debit: debit.toFixed(2), credit: credit.toFixed(2) };
  });
  const debits = normalized.reduce((sum, line) => sum.plus(line.debit), new Decimal(0));
  const credits = normalized.reduce((sum, line) => sum.plus(line.credit), new Decimal(0));
  if (!debits.eq(credits)) throw new Error('Journal debits must equal credits.');
  return normalized;
}
