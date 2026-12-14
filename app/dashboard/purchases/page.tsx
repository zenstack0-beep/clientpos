import Decimal from 'decimal.js';
import Link from 'next/link';
import { ChevronLeft } from 'lucide-react';
import styles from './purchase-layout.module.css';
import { requireUser } from '@/lib/auth/current-user';
import { hasPermission } from '@/lib/auth/permissions';
import { PurchaseForm } from './purchase-form';
import { PurchaseTable, type PurchaseRow } from './purchase-table';
import { parseOverviewRange } from '@/modules/dashboard/date-range';
import { overviewDivisionScope } from '@/modules/dashboard/overview';

import { pagination } from '@/lib/pagination';
import { ListPagination } from '../list-pagination';

export const dynamic = 'force-dynamic';

const divisionNames: Record<string, string> = { 'aquarium-shop': 'Aquarium Shop', 'fish-farm': 'Fish Farm', 'aquarium-service': 'Aquarium Service' };

export default async function PurchasesPage({ searchParams }: { searchParams: Promise<{ from?: string; to?: string; divisionId?: string; locationId?: string; page?: string }> }) {
  const { user, database } = await requireUser();
  const canManage = hasPermission(user.role, 'purchases.manage');
  const canReadFinancials = hasPermission(user.role, 'accounting.read');
  if (!canManage && !canReadFinancials) return <section className="offline-page"><h1>Access denied</h1><p>Your role cannot view supplier receipts.</p><Link href="/dashboard">Back to overview</Link></section>;
  const params = await searchParams;
  const range = params.from || params.to ? parseOverviewRange(params.from || null, params.to || null) : null;
  const divisionIds = overviewDivisionScope(user.role);
  const purchaseFilter: Record<string, unknown> = { divisionId: { $in: divisionIds } };
  if (range) purchaseFilter.occurredAt = { $gte: range.start, $lt: range.endExclusive };
  if (params.divisionId && divisionIds.includes(params.divisionId)) purchaseFilter.divisionId = params.divisionId;
  if (params.locationId && (user.role === 'owner' || user.role === 'manager')) purchaseFilter.locationId = params.locationId;
  const purchaseRecords = database.collection('purchases');
  const paging = pagination(params.page, await purchaseRecords.countDocuments(purchaseFilter));
  const [suppliers, products, locations, config, purchases, supplierBalances, activeCashSession] = await Promise.all([
    database.collection('suppliers').find({ active: true }, { projection: { _id: 0, id: 1, name: 1 }, sort: { name: 1, _id: 1 } }).toArray(),
    database.collection('products').find({ active: true, trackStock: true }, { projection: { _id: 0, id: 1, name: 1, sku: 1, unitId: 1, cost: 1 }, sort: { name: 1, _id: 1 } }).toArray(),
    database.collection('inventory_locations').find({ active: true }, { projection: { _id: 0, id: 1, name: 1, divisionIds: 1 }, sort: { name: 1 } }).toArray(),
    database.collection<{ _id: string; units: Array<{ id: string; name: string; precision: number }> }>('catalog_config').findOne({ _id: 'main' }, { projection: { units: 1 } }),
    purchaseRecords.find(purchaseFilter, { projection: { _id: 0, id: 1, purchaseNumber: 1, supplierInvoiceNumber: 1, supplierName: 1, divisionId: 1, locationId: 1, totalAmount: 1, paidAmount: 1, dueAmount: 1, status: 1, void: 1, occurredAt: 1 }, sort: { occurredAt: -1, _id: -1 }, skip: paging.offset, limit: paging.pageSize }).toArray(),
    database.collection('supplier_balances').find({}, { projection: { _id: 0, supplierId: 1, advance: 1 } }).toArray(),
    database.collection<{ id: string; divisionId: string }>('cash_sessions').findOne({ cashierUserId: user.id, status: 'open' }, { projection: { _id: 0, id: 1, divisionId: 1 } })
  ]);
  const advanceBySupplier = new Map(supplierBalances.map(row => [String(row.supplierId), String(row.advance || '0.00')]));
  const safeSuppliers = suppliers.map(row => ({ id: String(row.id), name: String(row.name), advance: advanceBySupplier.get(String(row.id)) || '0.00' }));
  const safeProducts = products.map(row => ({ id: String(row.id), name: String(row.name), sku: String(row.sku), unitId: String(row.unitId), unitName: config?.units.find(unit => unit.id === row.unitId)?.name || String(row.unitId), latestCost: String(row.cost || '0.00') }));
  const safeLocations = locations.map(row => ({ id: String(row.id), name: String(row.name), divisionIds: Array.isArray(row.divisionIds) ? row.divisionIds.map(String) : [] }));
  // Fetch only allocations for the invoices visible on this page. Return credits
  // reduce the balance but are not cash paid to the supplier.
  const allocations = purchases.length ? await database.collection<{ purchaseId: string; amount: { toString(): string }; sourceType?: string }>('supplier_payment_allocations').find({
    purchaseId: { $in: purchases.map(row => String(row.id)) }
  }, { projection: { _id: 0, purchaseId: 1, amount: 1, sourceType: 1 } }).toArray() : [];
  const totals = new Map<string, { payments: Decimal; credits: Decimal }>();
  for (const entry of allocations) {
    const total = totals.get(entry.purchaseId) || { payments: new Decimal(0), credits: new Decimal(0) };
    const field = entry.sourceType === 'purchase-return-credit' ? 'credits' : 'payments';
    total[field] = total[field].plus(entry.amount.toString());
    totals.set(entry.purchaseId, total);
  }
  const serverRows: PurchaseRow[] = purchases.map(row => {
    const allocated = totals.get(String(row.id));
    const voided = row.status === 'void' || row.void === true;
    return {
      id: String(row.id), purchaseNumber: String(row.purchaseNumber), supplierInvoiceNumber: String(row.supplierInvoiceNumber), supplierName: String(row.supplierName),
      division: divisionNames[String(row.divisionId)] || String(row.divisionId), divisionId: String(row.divisionId), locationId: String(row.locationId || ''), totalAmount: String(row.totalAmount), paidAmount: voided ? '—' : new Decimal(String(row.paidAmount ?? '0')).plus(allocated?.payments ?? 0).toFixed(2),
      dueAmount: Decimal.max(0, new Decimal(String(row.dueAmount ?? '0')).minus(allocated?.payments ?? 0).minus(allocated?.credits ?? 0)).toFixed(2),
      occurredAt: row.occurredAt ? new Date(String(row.occurredAt)).toISOString() : '', status: voided ? 'void' : 'received'
    };
  });
  return <div className="dashboard-shell"><section className="dashboard-main">
    <div className="page-back"><Link href="/dashboard"><ChevronLeft size={15}/> Overview</Link></div>
    {!canManage && <header className={styles.header}><h1>Purchases &amp; Goods Receiving</h1></header>}
    {range && <small>Filtered: {range.range.from} to {range.range.to}{params.divisionId ? ` · ${params.divisionId.replaceAll('-', ' ')}` : ''}</small>}
    {canManage && <PurchaseForm products={safeProducts} suppliers={safeSuppliers} locations={safeLocations} userId={user.id} activeCashSession={activeCashSession ? { id: String(activeCashSession.id), divisionId: String(activeCashSession.divisionId) } : undefined}/>}
    <PurchaseTable key={paging.page} includePending={paging.page === 1} serverRows={serverRows} userId={user.id} role={user.role} filters={{ from: range?.range.from || '', to: range?.range.to || '', divisionId: params.divisionId || '', locationId: user.role === 'owner' || user.role === 'manager' ? params.locationId || '' : '' }}/>
    <ListPagination pathname="/dashboard/purchases" params={params} paging={paging} label="Purchases"/>
  </section></div>;
}
