import Decimal from 'decimal.js';
import type { Db, Filter } from 'mongodb';
import { splitReceiptLine, type ReceiptLine } from './placements';

type Scalar = string | number | { toString(): string };
type Receipt = { id: string; purchaseNumber: string; supplierName?: string; createdByUserId?: string; locationId?: string; divisionId: string; occurredAt: Date; items?: ReceiptLine[]; totalAmount: Scalar; status?: string; void?: boolean };
export type PurchaseDestination = { divisionId?: string; locationId?: string };
type Period = { start: Date; endExclusive: Date };
const colombo = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Colombo', year: 'numeric', month: '2-digit', day: '2-digit' });
const warehouse = 'main-warehouse';

export async function readDestinationPurchases(db: Db, period: Period, scope: PurchaseDestination) {
  const { divisionId, locationId } = scope;
  const byLocation = Boolean(locationId);
  const locations = locationId || divisionId;
  if (!locations) throw new Error('A receiving division or location is required.');
  const base: Filter<Receipt> = { occurredAt: { $gte: period.start, $lt: period.endExclusive }, void: { $ne: true }, status: { $ne: 'void' } };
  const match: Filter<Receipt> = { ...base, $or: [
    byLocation ? { locationId } : { divisionId, locationId: { $ne: warehouse } },
    { 'items.allocations.locationId': locations },
  ] };
  const belongs = (part: { locationId: string; divisionId: string }) => byLocation
    ? part.locationId === locationId && (!divisionId || locationId === warehouse || part.divisionId === divisionId)
    : part.divisionId === divisionId && part.locationId !== warehouse;
  let total = new Decimal(0), count = 0;
  const days = new Map<string, Decimal>();
  const latest: Array<{ id: string; purchaseNumber: string; supplierName?: string; createdByUserId?: string; divisionId: string; occurredAt: Date; totalAmount: string }> = [];
  for await (const row of db.collection<Receipt>('purchases').find(match, { projection: { _id:0, id:1,purchaseNumber:1,supplierName:1,createdByUserId:1,locationId:1,divisionId:1,occurredAt:1,items:1,totalAmount:1 },
    sort: {occurredAt:-1, id:1}, maxTimeMS:7000 })) {
    const actual = row.locationId || row.divisionId;
    const parts = row.items?.length
      ? row.items.flatMap(line => splitReceiptLine(line, actual, row.divisionId)).filter(belongs)
      : belongs({locationId:actual,divisionId:row.divisionId}) ? [{amount:row.totalAmount.toString()}] : [];
    if (!parts.length) continue;
    const value = parts.reduce((sum, row) => sum.plus(row.amount),new Decimal(0));
    total = total.plus(value);
    count++;
    const day = colombo.format(row.occurredAt);
    days.set(day, (days.get(day) || new Decimal(0)).plus(value));
    if (latest.length < 8) latest.push({ id:row.id,purchaseNumber:row.purchaseNumber,supplierName:row.supplierName,
      createdByUserId:row.createdByUserId,divisionId:divisionId || row.divisionId,occurredAt:row.occurredAt,totalAmount:value.toFixed(2) });
  }
  return { amount:total.toFixed(2), count, days:[...days].map(([_id,amount])=>({_id, amount:amount.toFixed(2)})), latest };
}
