import Decimal from 'decimal.js';
import { decimal, money } from '@/lib/financial/decimal';

export type AccountActivityInput = {
  id: string;
  occurredAt: Date | string;
  createdAt: Date | string;
  reference: string;
  description: string;
  direction: 'increase' | 'decrease';
  amount: string;
  order?: number;
};

export type AccountStatementRow = Omit<AccountActivityInput, 'direction' | 'amount' | 'order' | 'occurredAt' | 'createdAt'> & {
  occurredAt: string;
  increaseAmount: string;
  decreaseAmount: string;
  balance: string;
};

export function buildAccountStatement(entries: AccountActivityInput[], openingBalance: string) {
  const ordered = [...entries].sort((left, right) => {
    const dateDifference = new Date(left.occurredAt).getTime() - new Date(right.occurredAt).getTime();
    if (dateDifference) return dateDifference;
    const createdDifference = new Date(left.createdAt).getTime() - new Date(right.createdAt).getTime();
    if (createdDifference) return createdDifference;
    return (left.order || 0) - (right.order || 0) || left.id.localeCompare(right.id);
  });

  let balance = money(openingBalance);
  const opening = balance.toFixed(2);
  const rows = ordered.map(entry => {
    const amount = money(decimal(entry.amount));
    if (amount.isNegative()) throw new Error('Statement activity amounts must not be negative.');
    balance = money(entry.direction === 'increase' ? balance.plus(amount) : balance.minus(amount));
    return {
      id: entry.id,
      occurredAt: new Date(entry.occurredAt).toISOString(),
      reference: entry.reference,
      description: entry.description,
      increaseAmount: entry.direction === 'increase' ? amount.toFixed(2) : '0.00',
      decreaseAmount: entry.direction === 'decrease' ? amount.toFixed(2) : '0.00',
      balance: balance.toFixed(2)
    };
  });

  return { openingBalance: opening, closingBalance: balance.toFixed(2), rows };
}

export function activityNetChange(entries: AccountActivityInput[]) {
  return money(entries.reduce((total, entry) => {
    const amount = decimal(entry.amount);
    return entry.direction === 'increase' ? total.plus(amount) : total.minus(amount);
  }, new Decimal(0))).toFixed(2);
}
