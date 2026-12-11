import Decimal from 'decimal.js';
import type { SaleDraft } from '@/lib/validation/sale';

type Tender = SaleDraft['payments'][number];

export function settlePosTender(total: Decimal, tenders: Tender[], allowCashChange = true) {
  const cashTendered = tenders.reduce((sum, line) => line.method === 'cash' ? sum.plus(line.amount) : sum, new Decimal(0));
  const nonCash = tenders.reduce((sum, line) => line.method !== 'cash' ? sum.plus(line.amount) : sum, new Decimal(0));
  const remainingForCash = total.minus(nonCash);
  const excess = cashTendered.minus(remainingForCash);
  if (remainingForCash.lt(0) || (excess.gt(0) && (!allowCashChange || remainingForCash.isZero()))) {
    throw new Error('PAYMENT_EXCEEDS_TOTAL');
  }
  const change = Decimal.max(0, excess);
  // Change reduces the cash portion only, starting at the last cash tender.
  let changeToAllocate = change;
  const payments = [...tenders].reverse().flatMap(line => {
    if (line.method !== 'cash' || changeToAllocate.isZero()) return [line];
    const reduction = Decimal.min(line.amount, changeToAllocate);
    changeToAllocate = changeToAllocate.minus(reduction);
    const applied = new Decimal(line.amount).minus(reduction);
    return applied.isZero() ? [] : [{ ...line, amount: applied.toFixed(2) }];
  }).reverse();
  return { payments, cashTendered, change, appliedCash: cashTendered.minus(change), paid: nonCash.plus(cashTendered).minus(change) };
}
