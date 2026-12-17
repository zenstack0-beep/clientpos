import Decimal from 'decimal.js';
import { Decimal128, type Db, type Filter } from 'mongodb';
import { splitReceiptLine, type ReceiptLine } from '@/modules/purchasing/placements';
import { bookedDateFilter } from './linked-sources';

type Scalar = string | number | { toString(): string };
const D = (value: Scalar) => new Decimal(value.toString());
type Receipt = { id: string; purchaseNumber: string; locationId: string; divisionId: string; occurredAt: Date; items?: ReceiptLine[]; totalAmount: Scalar; supplierInvoiceNumber?: string; createdByUserId?: string; createdAt?: Date; status?: string; void?: boolean };
type Transfer = { id: string; productId: string; notes?: string; createdAt?: Date; createdByUserId?: string; purchaseId?: string; transferNumber: string; productName: string; unitId: string; quantity: Scalar; totalCost: Scalar; divisionId: string; destinationDivisionId?: string; sourceLocationId: string; destinationLocationId: string; occurredAt: Date; status: string };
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
    if (pageSize === 0) return;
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
        add({ ...base, key: record.id, product: 'Legacy receipt', quantity: '—', unit: '', to: locationLabel(record.locationId || record.divisionId), amount: D(record.totalAmount).toFixed(2) });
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
  for await (const receipt of receipts.find({ ...dated, 'items.allocations.0': { $exists: true } }, {
    projection: { locationId: 1, divisionId: 1, supplierInvoiceNumber: 1, createdByUserId: 1, createdAt: 1, occurredAt: 1, 'items.productId': 1, 'items.allocations': 1 },
    maxTimeMS: 6000,
  })) {
    const legacy = new Map<string, { productId: string; locationId: string; quantity: string; count: number }>();
    for (const line of receipt.items ?? []) for (const allocation of line.allocations ?? []) {
      if (allocation.transferId) { linked.add(allocation.transferId); continue; }
      if (!line.productId) continue;
      const quantity = D(allocation.quantity).toString();
      const key = JSON.stringify([line.productId, allocation.locationId, quantity]);
      const existing = legacy.get(key);
      if (existing) existing.count++;
      else legacy.set(key, { productId: line.productId, locationId: allocation.locationId, quantity, count: 1 });
    }
    if (!receipt.supplierInvoiceNumber || !receipt.createdByUserId || !(receipt.createdAt instanceof Date) || !(receipt.occurredAt instanceof Date)) continue;
    if (!Number.isFinite(receipt.createdAt.getTime()) || !Number.isFinite(receipt.occurredAt.getTime())) continue;
    for (const allocation of legacy.values()) {
      const matches = await database.collection<Transfer>('inventory_transfers').find({
        sourceLocationId: receipt.locationId, destinationLocationId: allocation.locationId, divisionId: receipt.divisionId,
        productId: allocation.productId, quantity: Decimal128.fromString(allocation.quantity), occurredAt: receipt.occurredAt,
        createdAt: { $gte: receipt.createdAt, $lte: new Date(receipt.createdAt.getTime() + 120_000) },
        createdByUserId: receipt.createdByUserId, notes: 'Goods receiving · ' + receipt.supplierInvoiceNumber, status: 'completed',
      }, { projection: { _id: 0, id: 1 }, maxTimeMS: 6000, limit: allocation.count + 1 }).toArray();
      if (matches.length === allocation.count) for (const match of matches) linked.add(match.id);
    }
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
  const actualPage = pageSize > 0 ? Math.min(page, Math.max(1, Math.ceil(count / pageSize))) : 1;
  return { count, totals: { purchase: totals.purchase.toFixed(2), incoming: totals.incoming.toFixed(2), outgoing: totals.outgoing.toFixed(2) },
    rows: rows.sort(order).slice((actualPage-1)*pageSize,actualPage*pageSize) };
}
