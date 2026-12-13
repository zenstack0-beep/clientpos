import { Decimal128, type ClientSession, type Db } from 'mongodb';

type Allocation = { locationId: string; quantity: string; transferId?: string };
type Receipt = {
  locationId: string; divisionId: string; supplierInvoiceNumber?: string; createdByUserId?: string;
  createdAt?: Date; occurredAt?: Date; items: Array<{ productId: string; allocations?: Allocation[] }>;
};

// The receipt flow now saves the exact transfer IDs; match legacy split receipts conservatively.
export async function assertPurchaseStockUnused(database: Db, session: ClientSession, receipt: Receipt) {
  if (!(receipt.createdAt instanceof Date) || !Number.isFinite(receipt.createdAt.getTime())) throw new Error('PURCHASE_VOID_HISTORY_UNAVAILABLE');
  const tracked = new Map<string, Set<string>>();
  const receiptTransfers = new Set<string>();
  const legacyAllocations = new Map<string, { productId: string; locationId: string; quantity: string; count: number }>();
  for (const item of receipt.items) {
    const locations = tracked.get(item.productId) || new Set([receipt.locationId]);
    for (const allocation of item.allocations || []) {
      locations.add(allocation.locationId);
      if (allocation.transferId) receiptTransfers.add(allocation.transferId);
      else {
        const key = JSON.stringify([item.productId, allocation.locationId, allocation.quantity]);
        const existing = legacyAllocations.get(key);
        if (existing) existing.count += 1;
        else legacyAllocations.set(key, { productId: item.productId, locationId: allocation.locationId, quantity: allocation.quantity, count: 1 });
      }
    }
    tracked.set(item.productId, locations);
  }
  for (const allocation of legacyAllocations.values()) {
    if (!receipt.supplierInvoiceNumber || !receipt.createdByUserId || !(receipt.occurredAt instanceof Date)) throw new Error('PURCHASE_VOID_HISTORY_UNAVAILABLE');
    const transfers = await database.collection('inventory_transfers').find({
      sourceLocationId: receipt.locationId, destinationLocationId: allocation.locationId, divisionId: receipt.divisionId,
      productId: allocation.productId, quantity: Decimal128.fromString(allocation.quantity),
      occurredAt: receipt.occurredAt, createdAt: { $gte: receipt.createdAt, $lte: new Date(receipt.createdAt.getTime() + 120_000) },
      createdByUserId: receipt.createdByUserId, notes: 'Goods receiving · ' + receipt.supplierInvoiceNumber, status: 'completed'
    }, { session, projection: { _id: 0, id: 1 }, limit: allocation.count + 1 }).toArray();
    if (transfers.length !== allocation.count) throw new Error('PURCHASE_VOID_HISTORY_UNAVAILABLE');
    for (const transfer of transfers) receiptTransfers.add(String(transfer.id));
  }
  const scopes = [...tracked].map(([productId, locations]) => ({ productId, locationId: { $in: [...locations] } }));
  if (!scopes.length) throw new Error('PURCHASE_VOID_HISTORY_UNAVAILABLE');
  const used = await database.collection('inventory_movements').findOne({
    $or: scopes,
    createdAt: { $gte: receipt.createdAt },
    quantityDelta: { $lt: Decimal128.fromString('0') },
    operationId: { $nin: [...receiptTransfers] }
  }, { session, projection: { _id: 1 } });
  if (used) throw new Error('PURCHASE_VOID_STOCK_USED');
}
