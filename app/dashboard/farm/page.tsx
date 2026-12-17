import { ModuleDashboard } from '../overview/module-dashboard';
import Link from 'next/link';
import { ChevronLeft } from 'lucide-react';
import { requireUser } from '@/lib/auth/current-user';
import { hasPermission } from '@/lib/auth/permissions';
import { parseOverviewRange } from '@/modules/dashboard/date-range';
import { pagination, type PageQuery } from '@/lib/pagination';
import { ListPagination } from '@/app/dashboard/list-pagination';
import { canClearFarmTank } from '@/modules/farm/clear-tank';
import { FarmWorkspace } from './farm-workspace';
import { canPostFarmSale, FARM_SALES_COLLECTION, type FarmSale } from '@/modules/farm/sales';
import { FarmSaleForm } from './farm-sale-form';
import { FarmSaleHistory } from './farm-sale-history';
import { readFarmCreditSummary, readFarmOutstandingBySale } from '@/modules/farm/receivables';

export const dynamic = 'force-dynamic';

export default async function FishFarmPage({ searchParams }: { searchParams: Promise<PageQuery> }) {
  const { user, database } = await requireUser();
  if (!hasPermission(user.role, 'farm.manage')) return <section className="offline-page"><h1>Access denied</h1><p>Your role cannot manage fish farm records.</p><Link href="/dashboard">Back to overview</Link></section>;
  const canPrice = hasPermission(user.role, 'sales.price.override');
  const canSell = canPostFarmSale(user.role);
  const canViewSales = hasPermission(user.role, 'accounting.read');
  const sales = database.collection<FarmSale>(FARM_SALES_COLLECTION);
  const params = await searchParams;
  const from = typeof params.from === 'string' ? params.from : null;
  const to = typeof params.to === 'string' ? params.to : null;
  const range = from || to ? parseOverviewRange(from, to) : null;
  const creditOnly = params.farmSales === 'credit';
  const metricRange = range ?? parseOverviewRange(null, null);
  const activity = params.activity === 'production' || params.activity === 'mortality' ? params.activity : undefined;
  const occurredAt = range ? { occurredAt: { $gte: range.start, $lt: range.endExclusive } } : {};
  const batchRows = database.collection('fish_batches');
  const farmRows = database.collection('farm_events');
  const tankHistory = database.collection('farm_tank_events');
  const baseFilter = { divisionId: 'fish-farm' as const, ...occurredAt };
  const saleFilter = { ...baseFilter, ...(creditOnly ? { paymentMethod: 'credit' as const } : {}) };
  const eventFilter = { ...baseFilter, ...(activity ? { type: activity } : {}) };
  const [batchCount, eventCount, tankEventCount, farmSaleCount, farmCredit, creditCustomers] = await Promise.all([
    batchRows.countDocuments(baseFilter), farmRows.countDocuments(eventFilter), tankHistory.countDocuments(baseFilter),
    canViewSales ? sales.countDocuments(saleFilter) : 0,
    canViewSales && metricRange ? readFarmCreditSummary(database, metricRange).catch(() => null) : undefined,
    canSell ? database.collection<{ id: string; name: string }>('customers').find({ active: true }, { projection: { _id: 0, id: 1, name: 1 }, sort: { name: 1, id: 1 } }).toArray() : []
  ]);
  const batchPage = pagination(params.batchPage, batchCount);
  const eventPage = pagination(params.eventPage, eventCount);
  const tankPage = pagination(params.tankPage, tankEventCount);
  const salePage = pagination(params.salePage, farmSaleCount);
  const batchFields = { _id: 0, id: 1, batchCode: 1, species: 1, tankId: 1, tankLabel: 1, producedQuantity: 1, remainingQuantity: 1, costingStatus: 1, status: 1, occurredAt: 1, ...(canPrice ? { sellingUnitPrice: 1 } : {}) };
  const [tanks, batches, events, tankEvents, availableBatches, saleRows] = await Promise.all([
    database.collection('farm_tanks').find({ divisionId: 'fish-farm' }, { projection: { _id: 0, id: 1, name: 1, type: 1, capacityLitres: 1, currentFishCount: 1, status: 1, location: 1, notes: 1, createdAt: 1 }, sort: { name: 1, id: 1 } }).toArray(),
    batchRows.find(baseFilter, { projection: batchFields, sort: { occurredAt: -1, id: 1 }, skip: batchPage.offset, limit: batchPage.pageSize }).toArray(),
    farmRows.find(eventFilter, { projection: { _id: 0, id: 1, type: 1, batchId: 1, tankId: 1, quantity: 1, reason: 1, notes: 1, occurredAt: 1 }, sort: { occurredAt: -1, id: 1 }, skip: eventPage.offset, limit: eventPage.pageSize }).toArray(),
    tankHistory.find(baseFilter, { projection: { _id: 0, id: 1, tankId: 1, type: 1, tankName: 1, tankType: 1, capacityLitres: 1, previousStatus: 1, status: 1, location: 1, notes: 1, occurredAt: 1 }, sort: { occurredAt: -1, id: 1 }, skip: tankPage.offset, limit: tankPage.pageSize }).toArray(),
    batchRows.find({ divisionId: 'fish-farm', status: 'active' }, { projection: batchFields, sort: { occurredAt: -1, id: 1 } }).toArray(),
    canViewSales ? sales.find(saleFilter, { sort: { occurredAt: -1, _id: 1 }, skip: salePage.offset, limit: salePage.pageSize }).toArray() : []
  ]);
  const outstandingBySale = canViewSales ? await readFarmOutstandingBySale(database, saleRows.filter(row => row.paymentMethod === 'credit').map(row => row._id)).catch(() => ({})) : {};
  const eventBatchIds = [...new Set(events.flatMap(row => typeof row.batchId === 'string' ? [row.batchId] : []))];
  const eventBatches = eventBatchIds.length ? await batchRows.find({ divisionId: 'fish-farm', id: { $in: eventBatchIds } }, { projection: { _id: 0, id: 1, batchCode: 1 } }).toArray() : [];
  const eventBatchLabels = Object.fromEntries(eventBatches.map(row => [String(row.id), String(row.batchCode)]));
  const initialTanks = tanks.map(row => ({ id: String(row.id), name: String(row.name), type: row.type === 'pond' ? 'pond' as const : 'tank' as const, capacityLitres: String(row.capacityLitres || '0'), currentFishCount: Number(row.currentFishCount || 0), status: row.status === 'maintenance' || row.status === 'inactive' ? row.status : 'active' as const, location: String(row.location || ''), notes: String(row.notes || ''), createdAt: new Date(row.createdAt as Date).toISOString() }));
  const publicBatch = (row: Record<string, unknown>) => ({ id: String(row.id), batchCode: String(row.batchCode), species: String(row.species), ...(canPrice && typeof row.sellingUnitPrice === 'string' ? { sellingUnitPrice: row.sellingUnitPrice } : {}), ...(typeof row.tankId === 'string' ? { tankId: row.tankId } : {}), tankLabel: String(row.tankLabel || ''), producedQuantity: String(row.producedQuantity), remainingQuantity: String(row.remainingQuantity), costingStatus: String(row.costingStatus), status: String(row.status), occurredAt: new Date(row.occurredAt as Date).toISOString() });
  const initialBatches = batches.map(publicBatch);
  const activeBatchOptions = availableBatches.map(publicBatch);
  const sellableBatches = canSell ? activeBatchOptions.flatMap(batch => {
    const tank = initialTanks.find(row => row.id === batch.tankId && row.status === 'active');
    const available = Math.min(Number(batch.remainingQuantity), tank?.currentFishCount ?? 0);
    return tank && Number.isSafeInteger(available) && available > 0 && /^\d+$/.test(batch.remainingQuantity)
      ? [{ id: batch.id, name: batch.species + ' · ' + batch.batchCode + ' · ' + tank.name, available, unitPrice: batch.sellingUnitPrice || '' }] : [];
  }) : [];
  const initialEvents = events.map(row => ({ id: String(row.id), type: String(row.type), batchId: String(row.batchId), ...(typeof row.tankId === 'string' ? { tankId: row.tankId } : {}), quantity: String(row.quantity), reason: typeof row.reason === 'string' ? row.reason : undefined, notes: String(row.notes || ''), occurredAt: new Date(row.occurredAt as Date).toISOString() }));
  const initialTankEvents = tankEvents.map(row => ({ id: String(row.id), tankId: String(row.tankId), type: String(row.type), tankName: typeof row.tankName === 'string' ? row.tankName : undefined, tankType: typeof row.tankType === 'string' ? row.tankType : undefined, capacityLitres: row.capacityLitres ? String(row.capacityLitres) : undefined, previousStatus: typeof row.previousStatus === 'string' ? row.previousStatus : undefined, status: typeof row.status === 'string' ? row.status : undefined, location: typeof row.location === 'string' ? row.location : undefined, notes: String(row.notes || ''), occurredAt: new Date(row.occurredAt as Date).toISOString() }));
  return <div className="dashboard-shell"><section className="dashboard-main"><div className="page-back"><Link href="/dashboard"><ChevronLeft size={15}/> Overview</Link></div><header className="dashboard-top"><div><h1>Fish farm</h1>{range && <small>Activity: {range.range.from} to {range.range.to}</small>}</div><span className="user-chip">{user.name}</span></header>{(from || to) && !range && <p className="form-error" role="alert">Choose a valid date range of up to 366 days. Showing today on the dashboard.</p>}<ModuleDashboard database={database} user={user} divisionId="fish-farm" from={range?.range.from} to={range?.range.to} farmCredit={farmCredit}/>
    {canSell && <FarmSaleForm userId={user.id} batches={sellableBatches} customers={creditCustomers.map(row => ({ id: row.id, name: row.name }))}/>}
    {canViewSales && <nav aria-label="Filter Farm sales" className="filter-actions" id="farm-sale-filters">
      <Link className="outline-button" aria-current={!creditOnly ? 'page' : undefined} href={farmHistoryLink(false, range?.range)}>All Farm sales</Link>
      <Link className="outline-button" aria-current={creditOnly ? 'page' : undefined} href={farmHistoryLink(true, range?.range)}>Credit sales only</Link>
    </nav>}
    {canViewSales && <FarmSaleHistory sales={saleRows} outstandingBySale={outstandingBySale} creditOnly={creditOnly} pagination={<ListPagination pathname="/dashboard/farm" params={params} paging={salePage} pageKey="salePage" anchor="farm-sales" label="Farm sales"/>}/>}
    <FarmWorkspace key={JSON.stringify([range?.range, activity, batchPage.page, eventPage.page, tankPage.page])} activity={activity} canClear={canClearFarmTank(user.role)} canPrice={canPrice} stockTank={typeof params.stockTank === 'string' ? params.stockTank : undefined} activeBatchOptions={activeBatchOptions} eventBatchLabels={eventBatchLabels}
    batchPagination={<ListPagination pathname="/dashboard/farm" params={params} paging={batchPage} pageKey="batchPage" anchor="fish-batches" label="Fish batches" />}
    tankHistoryPagination={<ListPagination pathname="/dashboard/farm" params={params} paging={tankPage} pageKey="tankPage" anchor="tank-history" label="Tank history" />}
    farmEventsPagination={<ListPagination pathname="/dashboard/farm" params={params} paging={eventPage} pageKey="eventPage" anchor="farm-events" label="Farm events" />} initialTanks={initialTanks} initialBatches={initialBatches} initialEvents={initialEvents} initialTankEvents={initialTankEvents} userId={user.id}/></section></div>;
}

function farmHistoryLink(creditOnly: boolean, range?: { from: string; to: string }) {
  const query = new URLSearchParams(range);
  if (creditOnly) query.set('farmSales', 'credit');
  return '/dashboard/farm' + (query.size ? '?' + query.toString() : '') + '#farm-sale-filters';
}
