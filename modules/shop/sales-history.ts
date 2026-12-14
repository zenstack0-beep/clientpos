import { type Db, type Document } from 'mongodb';
import Decimal from 'decimal.js';
import { hasPermission } from '@/lib/auth/permissions';
import { decimal } from '@/lib/financial/decimal';
import { parseOverviewRange } from '@/modules/dashboard/date-range';
import { overviewDivisionScope } from '@/modules/dashboard/overview';

export type SalesHistoryParams = { q?: string; from?: string; to?: string; divisionId?: string; locationId?: string; productId?: string; page?: string };
export type SalesHistoryDivision = 'aquarium-shop' | 'aquarium-service';

type HistoryUser = { id: string; role: string; name: string };
export const historySort = { createdAt: -1, _id: -1 } as const;
export const historyProjection = { _id: 0, id: 1, invoiceNumber: 1, customerName: 1, totalAmount: 1, paidAmount: 1, dueAmount: 1, occurredAt: 1, serviceJobNumber: 1, createdByUserId: 1, payments: 1, status: 1, void: 1, reversal: 1 };

// The Shop list only needs the saved display fields, not cost or stock snapshots.
// CSV and the separately scoped Service list keep the original projection.
export const shopHistoryProjection = { ...historyProjection, 'items.name': 1, 'items.quantity': 1 };

function savedSoldItems(items: unknown) {
  if (!Array.isArray(items)) return [];
  return items.map((line: unknown) => {
    const item = line && typeof line === 'object' ? line as { name?: unknown; quantity?: unknown } : {};
    const name = typeof item.name === 'string' && item.name.trim() ? item.name.trim() : 'Unnamed item';
    let quantity: string | null = null;
    if (item.quantity !== null && item.quantity !== undefined) {
      try {
        const amount = decimal(String(item.quantity));
        if (amount.gt(0)) quantity = amount.toFixed();
      } catch { /* Older malformed snapshots do not have a reliable quantity. */ }
    }
    return { name, quantity };
  });
}

const text = (value: unknown, maximum = 100) => typeof value === 'string' ? value.trim().slice(0, maximum) : '';
const escapeRegex = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

export function salesHistorySelection(user: HistoryUser, divisionId: SalesHistoryDivision, raw: SalesHistoryParams) {
  if (!overviewDivisionScope(user.role).includes(divisionId)) return null;
  const canReadAll = hasPermission(user.role, 'sales.read.all') || hasPermission(user.role, 'accounting.read');
  if (!canReadAll && !hasPermission(user.role, 'sales.read.own')) return null;
  const q = text(raw.q), from = text(raw.from, 10), to = text(raw.to, 10);
  const locationId = user.role === 'owner' || user.role === 'manager' ? text(raw.locationId) : '';
  const productId = /^[a-zA-Z0-9_-]{1,100}$/.test(text(raw.productId)) ? text(raw.productId) : '';
  // Date ranges are opt-in: a search or unfiltered list must also find older POS bills.
  const range = from || to ? parseOverviewRange(from || null, to || null) : null;
  const invalidRange = Boolean((from || to) && !range);
  const filter: Record<string, unknown> = { divisionId: { $in: [divisionId] } };
  if (!canReadAll) filter.createdByUserId = user.id;
  if (range) filter.occurredAt = { $gte: range.start, $lt: range.endExclusive };
  if (invalidRange) filter.id = { $in: [] };
  if (locationId) filter.locationId = locationId;
  if (productId) filter['items.productId'] = productId;
  if (q) filter.$or = ['invoiceNumber', 'customerName', 'items.name', 'items.sku', 'items.imei'].map(field => ({ [field]: { $regex: escapeRegex(q), $options: 'i' } }));
  const params = { q: q || undefined, from: from || undefined, to: to || undefined, locationId: locationId || undefined, productId: productId || undefined, page: raw.page };
  return { filter, params, invalidRange };
}

export async function hydrateSalesHistory(database: Db, user: HistoryUser, sales: Document[]) {
  const ids = sales.map(sale => String(sale.id));
  const cashierIds = [...new Set(sales.flatMap(sale => typeof sale.createdByUserId === 'string' && sale.createdByUserId !== user.id ? [sale.createdByUserId] : []))];
  const [allocations, returns, cashiers] = await Promise.all([
    ids.length ? database.collection<{ saleId: string; amount: { toString(): string }; sourceType?: string }>('payment_allocations').find({ saleId: { $in: ids } }, { projection: { _id: 0, saleId: 1, amount: 1, sourceType: 1 } }).toArray() : [],
    ids.length ? database.collection<{ saleId: string }>('sale_returns').find({ saleId: { $in: ids } }, { projection: { _id: 0, saleId: 1 } }).toArray() : [],
    cashierIds.length ? database.collection<{ id: string; name: string }>('users').find({ id: { $in: cashierIds } }, { projection: { _id: 0, id: 1, name: 1 } }).toArray() : []
  ]);
  const allocatedBySale = new Map<string, Decimal>(), paidAfterSale = new Map<string, Decimal>();
  for (const allocation of allocations) {
    allocatedBySale.set(allocation.saleId, (allocatedBySale.get(allocation.saleId) || new Decimal(0)).plus(allocation.amount.toString()));
    if (allocation.sourceType !== 'sale-return-credit') paidAfterSale.set(allocation.saleId, (paidAfterSale.get(allocation.saleId) || new Decimal(0)).plus(allocation.amount.toString()));
  }
  const cashiersById = new Map(cashiers.map(cashier => [cashier.id, cashier.name]));
  const hasReturn = new Set(returns.map(row => row.saleId));
  return sales.map(sale => {
    const id = String(sale.id), voided = sale.status === 'void' || sale.void === true;
    const balance = voided ? new Decimal(0) : Decimal.max(0, decimal(String(sale.dueAmount ?? '0')).minus(allocatedBySale.get(id) || 0));
    const status = voided ? sale.reversal?.kind === 'adjust' ? 'Adjusted' : 'Void' : balance.gt(0) ? 'Balance due' : 'Completed';
    return {
      id, invoiceNumber: String(sale.invoiceNumber), customerName: String(sale.customerName || 'Walk-in'),
      date: sale.occurredAt ? new Date(String(sale.occurredAt)).toLocaleString('en-LK', { timeZone: 'Asia/Colombo', dateStyle: 'medium', timeStyle: 'short' }) : '',
      cashier: sale.createdByUserId === user.id ? user.name : cashiersById.get(String(sale.createdByUserId)) || '—',
      total: decimal(String(sale.totalAmount ?? '0')).toFixed(2), paidAtIssue: decimal(String(sale.paidAmount ?? '0')).toFixed(2),
      paid: decimal(String(sale.paidAmount ?? '0')).plus(paidAfterSale.get(id) || 0).toFixed(2), balance: balance.toFixed(2),
      status, returned: hasReturn.has(id), unverified: !voided && Array.isArray(sale.payments) && sale.payments.some(payment => payment.status === 'unverified'),
      soldItems: savedSoldItems(sale.items),
      serviceJobNumber: typeof sale.serviceJobNumber === 'string' ? sale.serviceJobNumber : ''
    };
  });
}

export function csvText(value: string) {
  // Prevent spreadsheet applications from interpreting names or IDs as formulas.
  const safe = /^[\s\u0000-\u001f]*[=+@-]|^[\t\r\n]/.test(value) ? "'" + value : value;
  return '"' + safe.replaceAll('"', '""') + '"';
}
