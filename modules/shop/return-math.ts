import Decimal from 'decimal.js';
import { decimal, money } from '@/lib/financial/decimal';

export function calculateReturnAmounts(input: {
  soldQuantity: string; requestedQuantity: string; alreadyReturnedQuantity: string;
  soldNetAmount: string; alreadyReturnedNetAmount: string;
  soldCostAmount: string; alreadyReturnedCostAmount: string; historicalUnitCost: string;
}) {
  const soldQuantity = decimal(input.soldQuantity);
  const requestedQuantity = decimal(input.requestedQuantity);
  const remainingQuantity = soldQuantity.minus(input.alreadyReturnedQuantity);
  if (requestedQuantity.lte(0) || requestedQuantity.gt(remainingQuantity)) throw new Error('RETURN_QUANTITY_EXCEEDS_SOLD');
  const remainingNet = decimal(input.soldNetAmount).minus(input.alreadyReturnedNetAmount);
  const netAmount = requestedQuantity.eq(remainingQuantity)
    ? remainingNet
    : money(decimal(input.soldNetAmount).times(requestedQuantity).div(soldQuantity));
  if (netAmount.gt(remainingNet) || netAmount.lt(0)) throw new Error('RETURN_AMOUNT_RECONCILIATION_REQUIRED');
  const remainingCost = decimal(input.soldCostAmount).minus(input.alreadyReturnedCostAmount);
  const partialCost = money(decimal(input.historicalUnitCost).times(requestedQuantity));
  if (remainingCost.lt(0) || partialCost.lt(0)) throw new Error('RETURN_COST_RECONCILIATION_REQUIRED');
  // Multiple partial restocks can round up repeatedly. Never restore more
  // value than this invoice line originally took out of inventory.
  const costAmount = requestedQuantity.eq(remainingQuantity) ? remainingCost : Decimal.min(remainingCost, partialCost);
  return { remainingQuantity, netAmount, costAmount };
}
