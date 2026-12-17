import Decimal from 'decimal.js';

type Scalar = string | number | { toString(): string };
type Placement = { locationId: string; quantity: Scalar; transferId?: string };
export type ReceiptLine = { productId?: string; name: string; unitId: string; quantity: Scalar; totalCost: Scalar; allocations?: Placement[] };
const D = (value: Scalar) => new Decimal(value.toString());
export function splitReceiptLine(line: ReceiptLine, locationId: string, divisionId: string) {
  const received = D(line.quantity);
  const total = D(line.totalCost);
  if (!received.isFinite() || !received.gt(0) || !total.isFinite()) throw new Error('Invalid receipt quantity or value.');
  const placements = (line.allocations || []).map(row => ({ locationId: row.locationId, divisionId: row.locationId, quantity: D(row.quantity) }));
  if (placements.some(row => !row.quantity.isFinite() || !row.quantity.gt(0) || row.locationId === locationId) ||
    new Set(placements.map(row => row.locationId)).size !== placements.length) throw new Error('Invalid receipt placements.');
  const remainder = received.minus(placements.reduce((sum,row) => sum.plus(row.quantity),new Decimal(0)));
  if (remainder.lt(0)) throw new Error('Invalid receipt placement quantity.');
  if (remainder.gt(0)) placements.push({ locationId, divisionId, quantity: remainder });
  let units = new Decimal(0), allocated = new Decimal(0);
  return placements.map(row => {
    units = units.plus(row.quantity);
    const cumulative = units.eq(received) ? total : total.times(units).div(received).toDecimalPlaces(2, Decimal.ROUND_HALF_UP);
    const amount = cumulative.minus(allocated);
    allocated = cumulative;
    return { ...row, quantity: row.quantity.toString(), amount: amount.toFixed(2) };
  });
}
