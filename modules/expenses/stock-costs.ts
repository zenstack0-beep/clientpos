import Decimal from 'decimal.js';
import type { Db, Filter } from 'mongodb';
import { splitReceiptLine, type ReceiptLine } from '@/modules/purchasing/placements';
import { bookedDateFilter } from './linked-sources';

type Scalar = string | number | { toString(): string };
const D = (value: Scalar) => new Decimal(value.toString());
type Receipt = { id: string; purchaseNumber: string; locationId: string; divisionId: string; occurredAt: Date; items?: ReceiptLine[]; totalAmount: Scalar; status?: string; void?: boolean };
type Transfer = { id: string; purchaseId?: string; transferNumber: string; productName: string; unitId: string; quantity: Scalar; totalCost: Scalar; divisionId: string; destinationDivisionId?: string; sourceLocationId: string; destinationLocationId: string; occurredAt: Date; status: string };
type CostRow = { key: string; kind: 'purchase' | 'incoming' | 'outgoing'; reference: string; purchaseId?: string; product: string; quantity: string; unit: string; amount: string; from: string; to: string; date: Date };
export const locationLabel = (id: string) => ({'main-warehouse': 'Main Warehouse','aquarium-shop': 'Aquarium Shop','fish-farm':'Fish Farm','aquarium-service':'Aquarium Service'} as Record<string,string>)[id] || id.replaceAll('-', ' ');

export async function readStockCosts(database: Db, scope: string, filters: { from?: string; to?: string }, page = 1, pageSize = 25) {
  const date = bookedDateFilter(filters), warehouse = scope === 'main-warehouse';
  const dated = filters.from || filters.to ? { occurredAt: date } : {};
  const purchaseFilter: Filter<Receipt> = { ...dated, $or: [
    warehouse ? { locationId: scope } : { divisionId: scope, locationId: { $ne: 'main-warehouse' } },
    { 'items.allocations.locationId': scope }
  ] };
  const transfersFilter: Filter<Transfer> = { ...dated, status:'completed', purchaseId: { $exists: false },
    $or: warehouse ? [{ sourceLocationId: scope }, { destinationLocationId: scope }]
      : [{ divisionId: scope, sourceLocationId: { $ne: 'main-warehouse' } }, { destinationDivisionId: scope, destinationLocationId: { $ne: 'main-warehouse' } },
        { destinationDivisionId: { $exists: false }, divisionId: scope, destinationLocationId: { $ne: 'main-warehouse' } }] };
  const totals = { purchase: new Decimal(0), incoming: new Decimal(0), outgoing: new Decimal(0) };
  const rows: CostRow[] = [];
  let count = 0;
  function add(row: CostRow) {
    count++;
    totals[row.kind] = totals[row.kind].plus(row.amount);
    rows.push(row);
    if (rows.length > page * pageSize * 2) {
      rows.sort(order);
      rows.length = page * pageSize;
    }
  }
  function order(a: CostRow,b: CostRow) { return b.date.getTime() - a.date.getTime() || a.key.localeCompare(b.key); }
  const receipts = database.collection<Receipt>('purchases');
  for await (const record of receipts.find(purchaseFilter, { maxTimeMS: 6000 })) {
    if (record.void === true || record.status === 'void') continue;
    const base = { kind: 'purchase' as const, reference: record.purchaseNumber, purchaseId: record.id, from: 'Supplier', date: record.occurredAt };
    if (!record.items?.length) {
      if (warehouse ? record.locationId === scope : record.divisionId === scope && record.locationId !== 'main-warehouse') {
        add({ ...base, key: record.id, product: 'Legacy receipt', quantity: '—', unit: '', to: locationLabel(record.locationId), amount: D(record.totalAmount).toFixed(2) });
      }
      continue;
    }
    for (const [index,line] of record.items.entries()) for (const part of splitReceiptLine(line, record.locationId, record.divisionId)) {
      if (warehouse ? part.locationId !== scope : part.divisionId !== scope || part.locationId === 'main-warehouse') continue;
      add({ ...base, key: record.id + ':' + index + ':' + part.locationId, product: line.name, quantity: part.quantity, unit: line.unitId, to: locationLabel(part.locationId), amount: part.amount });
    }
  }
  const linked = new Set<string>();
  // Legacy receipt allocations created paired transfer documents. Exclude them
  // even when reading the sending side or the original receipt was voided.
  for await (const receipt of receipts.find({ ...dated, 'items.allocations.transferId': { $exists: true } }, { projection: { 'items.allocations.transferId': 1 }, maxTimeMS: 6000 })) {
    for (const line of receipt.items ?? []) for (const allocation of line.allocations ?? []) if (allocation.transferId) linked.add(allocation.transferId);
  }
  for await (const transfer of database.collection<Transfer>('inventory_transfers').find(transfersFilter, { maxTimeMS: 6000 })) {
    if (linked.has(transfer.id)) continue;
    const src = warehouse ? transfer.sourceLocationId === scope : transfer.divisionId === scope && transfer.sourceLocationId !== 'main-warehouse';
    const dst = warehouse ? transfer.destinationLocationId === scope : (transfer.destinationDivisionId ?? transfer.divisionId) === scope && transfer.destinationLocationId !== 'main-warehouse';
    const base = { reference: transfer.transferNumber, product: transfer.productName, quantity: D(transfer.quantity).toString(), unit: transfer.unitId, amount: D(transfer.totalCost).toFixed(2),
      from: locationLabel(transfer.sourceLocationId), to: locationLabel(transfer.destinationLocationId), date: transfer.occurredAt };
    if (src) add({ ...base, key: transfer.id+':out', kind:'outgoing' });
    if (dst) add({ ...base, key: transfer.id+':in', kind:'incoming' });
  }
  const actualPage = Math.min(page, Math.max(1, Math.ceil(count / pageSize)));
  return { count, totals: { purchase: totals.purchase.toFixed(2), incoming: totals.incoming.toFixed(2), outgoing: totals.outgoing.toFixed(2) },
    rows: rows.sort(order).slice((actualPage-1)*pageSize,actualPage*pageSize) };
}
