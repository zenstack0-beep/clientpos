import Decimal from 'decimal.js';
import { decimal, money } from '@/lib/financial/decimal';

export function calculatePurchaseReturnValue(input: {
  receivedQuantity: string; requestedQuantity: string; previouslyReturnedQuantity: string;
  receivedCost: string; previouslyReturnedCost: string;
}) {
  const received = decimal(input.receivedQuantity), requested = decimal(input.requestedQuantity);
  const remainingQuantity = received.minus(input.previouslyReturnedQuantity);
  if (requested.lte(0) || requested.gt(remainingQuantity)) throw new Error('PURCHASE_RETURN_QUANTITY_EXCEEDS_RECEIVED');
  const remainingCost = decimal(input.receivedCost).minus(input.previouslyReturnedCost);
  const returnCost = requested.eq(remainingQuantity)
    ? remainingCost
    : money(decimal(input.receivedCost).times(requested).div(received));
  if (returnCost.lt(0) || returnCost.gt(remainingCost)) throw new Error('PURCHASE_RETURN_COST_RECONCILIATION_REQUIRED');
  return { remainingQuantity, returnCost: returnCost.toDecimalPlaces(2, Decimal.ROUND_HALF_UP) };
}

export function calculateInventoryReturnCost(input: { onHandQuantity: string; requestedQuantity: string; stockValue: string }) {
  const onHand = decimal(input.onHandQuantity), requested = decimal(input.requestedQuantity), stockValue = money(input.stockValue);
  if (onHand.lte(0) || requested.lte(0) || requested.gt(onHand) || stockValue.isNegative()) throw new Error('PURCHASE_RETURN_STOCK_RECONCILIATION_REQUIRED');
  const stockCost = requested.eq(onHand) ? stockValue : money(stockValue.times(requested).div(onHand));
  return { remainingQuantity: onHand.minus(requested), stockCost, remainingStockValue: money(stockValue.minus(stockCost)) };
}
