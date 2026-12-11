import Decimal from 'decimal.js';
import { money } from '@/lib/financial/decimal';
import { allocateInvoiceDiscount } from './invoice-math';

export type DiscountInput = { mode: 'amount' | 'percent'; value: string };
export const noPosDiscount: DiscountInput = { mode: 'amount', value: '0.00' };
export const POS_MARGIN_ERROR = 'Discount is higher than the available profit. Lower the discount and try again.';

export function amountForPosDiscount(input: DiscountInput, base: Decimal) {
  const value = input.value.trim() || '0';
  if (!/^(?:\d{1,12}(?:\.\d{1,2})?|\.\d{1,2})$/.test(value)) throw new Error('INVALID_DISCOUNT');
  const amount = new Decimal(value);
  if (input.mode === 'percent' && amount.gt(100)) throw new Error('INVALID_DISCOUNT');
  const result = input.mode === 'percent' ? money(base.times(amount).div(100)) : money(amount);
  if (result.gt(base)) throw new Error('INVALID_DISCOUNT');
  return result;
}

export function posMarginHeadroom(net: Decimal, verifiedCost: Decimal | null) {
  return verifiedCost === null || !verifiedCost.isFinite() || verifiedCost.lt(0) ? new Decimal(0) : Decimal.max(0, net.minus(verifiedCost));
}

export function allocateMarginSafeBillDiscount(remainingMargins: Decimal[], discount: Decimal) {
  const totalMargin = remainingMargins.reduce((sum, line) => sum.plus(line), new Decimal(0));
  if (discount.gt(totalMargin)) throw new Error('DISCOUNT_EXCEEDS_MARGIN');
  return allocateInvoiceDiscount(remainingMargins, discount);
}

export function validatePosDiscountLimit(totalDiscount: Decimal, gross: Decimal, limit: number) {
  if (gross.gt(0) && totalDiscount.times(100).gt(gross.times(limit))) throw new Error('DISCOUNT_LIMIT_EXCEEDED');
}
