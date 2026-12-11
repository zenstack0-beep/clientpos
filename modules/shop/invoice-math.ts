import Decimal from 'decimal.js';
import { money } from '@/lib/financial/decimal';

// Round the running proportional allocation, not each line in isolation. Differences
// between rounded cumulative shares are cent-exact, and a zero line gets no discount.
export function allocateInvoiceDiscount(netBeforeDiscount: Decimal[], discount: Decimal): Decimal[] {
  const total = netBeforeDiscount.reduce((sum, line) => sum.plus(line), new Decimal(0));
  let cumulative = new Decimal(0), alreadyAllocated = new Decimal(0);
  return netBeforeDiscount.map(line => {
    cumulative = cumulative.plus(line);
    const allocation = total.isZero() ? new Decimal(0) : money(discount.times(cumulative).div(total));
    const share = allocation.minus(alreadyAllocated);
    alreadyAllocated = allocation;
    return share;
  });
}

export function invoicePaymentLabel(outstanding: string, hasUnverifiedPayment: boolean) {
  if (!new Decimal(outstanding).isZero()) return 'BALANCE DUE';
  return hasUnverifiedPayment ? 'PAYMENT UNVERIFIED' : 'PAID';
}
