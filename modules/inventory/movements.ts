import Decimal from 'decimal.js';
import { decimal, money, quantity } from '@/lib/financial/decimal';
import { issueAtBookValue, receiveAtBookValue, receiveAtWeightedAverage, type RecordedStockCost, type StockCost } from '@/modules/costing/weighted-average';

export type InventoryMovement = {
  id: string;
  operationId: string;
  productId: string;
  divisionId: string;
  locationId: string;
  kind: 'receipt' | 'issue' | 'transfer-out' | 'transfer-in' | 'adjustment' | 'consumption' | 'mortality' | 'return' | 'purchase-return';
  quantityDelta: string;
  unitCost: string;
  totalCost: string;
  transferId?: string;
  occurredAt: string;
};

export function receiveMovement(input: Omit<InventoryMovement, 'kind' | 'quantityDelta' | 'unitCost' | 'totalCost'> & { quantity: string; unitCost: string }, current: StockCost) {
  const { quantity: quantityText, unitCost: unitCostText, ...movementBase } = input;
  const qty = quantity(quantityText), unitCost = decimal(unitCostText).toDecimalPlaces(8, Decimal.ROUND_HALF_UP);
  if (qty.lte(0) || unitCost.isNegative()) throw new Error('Receipt quantity and unit cost must be valid and non-negative.');
  const balance = receiveAtWeightedAverage(current, { quantity: qty.toFixed(3), unitCost: unitCost.toFixed(2) });
  return {
    balance,
    movement: { ...movementBase, kind: 'receipt' as const, quantityDelta: qty.toFixed(3), unitCost: unitCost.toFixed(8), totalCost: money(qty.times(unitCost)).toFixed(2) }
  };
}

export function transferStock(input: {
  operationId: string; transferId: string; productId: string; divisionId: string;
  sourceLocationId: string; destinationLocationId: string; quantity: string; occurredAt: string;
}, source: RecordedStockCost, destination: RecordedStockCost, exactReceiptCost?: string) {
  if (input.sourceLocationId === input.destinationLocationId) throw new Error('Source and destination locations must differ.');
  const qty = quantity(input.quantity);
  const issued = issueAtBookValue(source, qty.toFixed(3), exactReceiptCost);
  const value = issued.costOfIssue;
  const received = receiveAtBookValue(destination, qty.toFixed(3), value);
  const shared = { operationId: input.operationId, productId: input.productId, divisionId: input.divisionId, transferId: input.transferId, occurredAt: input.occurredAt, unitCost: issued.unitCostOfIssue, totalCost: value };
  return {
    source: issued.remaining,
    destination: received,
    movements: [
      { ...shared, id: `${input.operationId}:out`, locationId: input.sourceLocationId, kind: 'transfer-out' as const, quantityDelta: qty.negated().toFixed(3) },
      { ...shared, id: `${input.operationId}:in`, locationId: input.destinationLocationId, kind: 'transfer-in' as const, quantityDelta: qty.toFixed(3) }
    ],
    internalRevenue: new Decimal(0).toFixed(2)
  };
}

export function adjustInventory(input: {
  operationId: string;
  adjustmentId: string;
  productId: string;
  divisionId: string;
  locationId: string;
  quantityDelta: string;
  unitCost?: string;
  occurredAt: string;
}, current: RecordedStockCost, precision = 3) {
  const delta = quantity(input.quantityDelta, precision);
  const onHand = quantity(current.quantity, precision);
  if (delta.isZero()) throw new Error('INVALID_ADJUSTMENT_QUANTITY');
  if (onHand.plus(delta).isNegative()) throw new Error('INSUFFICIENT_STOCK');

  const amount = delta.abs();
  const unitCost = delta.isPositive() ? decimal(input.unitCost || '0') : decimal(current.averageUnitCost);
  if (unitCost.isNegative()) throw new Error('INVALID_ADJUSTMENT_COST');
  const issue = delta.isNegative() ? issueAtBookValue(current, amount.toFixed(precision)) : null;
  const totalCost = issue?.costOfIssue ?? money(amount.times(unitCost)).toFixed(2);
  const adjusted = issue?.remaining ?? receiveAtBookValue(current, amount.toFixed(precision), totalCost);

  return {
    balance: adjusted,
    movement: {
      id: `${input.operationId}:adjustment`,
      operationId: input.operationId,
      productId: input.productId,
      divisionId: input.divisionId,
      locationId: input.locationId,
      kind: 'adjustment' as const,
      quantityDelta: delta.toFixed(precision),
      unitCost: issue?.unitCostOfIssue ?? unitCost.toFixed(8),
      totalCost,
      occurredAt: input.occurredAt
    },
    quantityDelta: delta.toFixed(precision),
    totalCost
  };
}
