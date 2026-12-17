import Decimal from 'decimal.js';
import { decimal, money, quantity } from '@/lib/financial/decimal';

export type StockCost = { quantity: string; averageUnitCost: string };
export type RecordedStockCost = StockCost & { stockValue?: string };
export type Receipt = { quantity: string; unitCost: string };

export function receiveAtWeightedAverage(current: StockCost, receipt: Receipt): StockCost {
  const oldQuantity = quantity(current.quantity);
  const receivedQuantity = quantity(receipt.quantity);
  const oldCost = decimal(current.averageUnitCost);
  const receivedCost = decimal(receipt.unitCost);
  if (oldQuantity.isNegative() || receivedQuantity.lte(0) || oldCost.isNegative() || receivedCost.isNegative()) throw new Error('Invalid quantity or cost for inventory receipt.');
  const totalQuantity = oldQuantity.plus(receivedQuantity);
  const totalValue = oldQuantity.times(oldCost).plus(receivedQuantity.times(receivedCost));
  return { quantity: totalQuantity.toFixed(3), averageUnitCost: totalValue.div(totalQuantity).toDecimalPlaces(8, Decimal.ROUND_HALF_UP).toFixed(8) };
}

export function issueAtAverageCost(current: StockCost, issued: string): { remaining: StockCost; costOfIssue: string } {
  const onHand = quantity(current.quantity), amount = quantity(issued), unitCost = decimal(current.averageUnitCost);
  if (amount.lte(0) || onHand.lt(amount) || unitCost.isNegative()) throw new Error('Insufficient or invalid stock for this issue.');
  return {
    remaining: { quantity: onHand.minus(amount).toFixed(3), averageUnitCost: unitCost.toDecimalPlaces(8, Decimal.ROUND_HALF_UP).toFixed(8) },
    costOfIssue: money(unitCost.times(amount)).toFixed(2)
  };
}

/** Issue from the recorded book value so the stock subledger and the journal use the same cents. */
export function issueAtBookValue(current: RecordedStockCost, issued: string, exactReceiptCost?: string) {
  const onHand = quantity(current.quantity), amount = quantity(issued);
  const average = decimal(current.averageUnitCost);
  const value = money(current.stockValue ?? onHand.times(average));
  if (amount.lte(0) || onHand.lt(amount) || average.isNegative() || value.isNegative()) throw new Error('Insufficient or invalid stock for this issue.');
  const remainingQuantity = onHand.minus(amount);
  const cost = exactReceiptCost === undefined
    ? (remainingQuantity.isZero() ? value : money(value.times(amount).div(onHand)))
    : money(exactReceiptCost);
  if (cost.isNegative() || cost.gt(value) || (remainingQuantity.isZero() && !cost.eq(value))) throw new Error('Receipt allocation does not match inventory book value.');
  const remainingValue = value.minus(cost);
  return {
    costOfIssue: cost.toFixed(2),
    unitCostOfIssue: cost.div(amount).toFixed(8),
    remaining: {
      quantity: remainingQuantity.toFixed(3),
      stockValue: remainingValue.toFixed(2),
      averageUnitCost: remainingQuantity.isZero() ? '0.00000000' : remainingValue.div(remainingQuantity).toFixed(8)
    }
  };
}

export function receiveAtBookValue(current: RecordedStockCost, received: string, incomingCost: string) {
  const onHand = quantity(current.quantity), amount = quantity(received);
  const stored = money(current.stockValue ?? onHand.times(decimal(current.averageUnitCost)));
  const incoming = money(incomingCost);
  if (onHand.isNegative() || amount.lte(0) || stored.isNegative() || incoming.isNegative()) throw new Error('Invalid quantity or cost for inventory receipt.');
  const nextQuantity = onHand.plus(amount), nextValue = stored.plus(incoming);
  return { quantity: nextQuantity.toFixed(3), stockValue: nextValue.toFixed(2), averageUnitCost: nextValue.div(nextQuantity).toFixed(8) };
}
