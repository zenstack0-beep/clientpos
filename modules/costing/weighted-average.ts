import Decimal from 'decimal.js';
import { decimal, money, quantity } from '@/lib/financial/decimal';

export type StockCost = { quantity: string; averageUnitCost: string };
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
