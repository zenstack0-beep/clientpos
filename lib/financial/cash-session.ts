import { decimal, money } from './decimal';

export type CashSessionAmounts = {
  openingCash: string;
  cashSales?: string;
  cashReceipts?: string;
  cashPayments?: string;
  cashRefunds?: string;
  cashPurchaseRefunds?: string;
  cashIn?: string;
  cashOut?: string;
  cashExpenses?: string;
};

export function calculateExpectedCash(row: CashSessionAmounts): string {
  return money(
    decimal(row.openingCash)
      .plus(row.cashSales || '0')
      .plus(row.cashReceipts || '0')
      .plus(row.cashPurchaseRefunds || '0')
      .plus(row.cashIn || '0')
      .minus(row.cashPayments || '0')
      .minus(row.cashRefunds || '0')
      .minus(row.cashOut || '0')
      .minus(row.cashExpenses || '0')
  ).toFixed(2);
}
