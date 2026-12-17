import { farmQuantity, serviceDashboardFilter } from './operation-filters';
import { shopSaleClassificationStages, shopSalesBreakdown, type ShopSalesBreakdown } from '@/modules/shop/sale-classification';
import Decimal from 'decimal.js';
import type { Db, Document } from 'mongodb';
import { hasPermission } from '@/lib/auth/permissions';
import { readDestinationPurchases, type PurchaseDestination } from '@/modules/purchasing/destination-summary';
import { readDivisionPerformance } from './division-performance';
import { expenseDivisionSchema } from '@/lib/validation/operating-expenses';
import { parseOverviewRange } from './date-range';
import type { OverviewDivisionOption, OverviewLocationOption, OverviewRange, OverviewSummary } from './types';

export type OverviewUser = { id: string; name: string; role: string };
export type OverviewQuery = { from: string | null; to: string | null; divisionId: string | null; locationId: string | null };

const allowedDivisions: Record<string, string[]> = {
  owner: ['aquarium-shop', 'fish-farm', 'aquarium-service'],
  manager: ['aquarium-shop', 'fish-farm', 'aquarium-service'],
  accountant: ['aquarium-shop', 'fish-farm', 'aquarium-service'],
  cashier: ['aquarium-shop'],
  farm_operator: ['fish-farm'],
  service_technician: ['aquarium-service']
};

const amount = (value: unknown) => String(value === undefined || value === null ? '0' : value);
const money = (value: Decimal) => value.toDecimalPlaces(2, Decimal.ROUND_HALF_UP).toFixed(2);
const iso = (value: unknown) => value instanceof Date ? value.toISOString() : new Date(String(value || 0)).toISOString();

function zeroPeriod() {
  return { salesAmount: '0.00', salesCount: 0, salesDiscounts: '0.00', averageInvoice: '0.00', shopSalesByType: undefined as ShopSalesBreakdown | undefined, purchaseAmount: '0.00', purchaseCount: 0, purchaseActivity: undefined as Awaited<ReturnType<typeof readDestinationPurchases>>['latest'] | undefined, salesByDivision: {} as Record<string, { amount: string; count: number }>, daily: [] as Array<{ date: string; sales: string; purchases: string }>, products: [] as OverviewSummary['topProducts'] };
}

async function readServiceFinancialSnapshot(database: Db, match: Document) {
  const [totals] = await database.collection('sales').aggregate([
    { $match: { ...match, divisionId: 'aquarium-service', serviceJobId: { $exists: true } } },
    { $lookup: { from: 'payment_allocations', localField: 'id', foreignField: 'saleId', pipeline: [
      { $group: { _id: null, received: { $sum: { $cond: [{ $eq: ['$sourceType', 'sale-return-credit'] }, 0, '$amount'] } }, applied: { $sum: '$amount' } } }
    ], as: 'allocations' } },
    { $lookup: { from: 'sale_returns', localField: 'id', foreignField: 'saleId', pipeline: [
      { $group: { _id: null, creditsAndRefunds: { $sum: '$refundAmount' }, refunds: { $sum: { $cond: [{ $eq: ['$refundMethod', 'customer_credit'] }, 0, '$refundAmount'] } } } }
    ], as: 'returns' } },
    { $set: { allocation: { $first: '$allocations' }, returned: { $first: '$returns' } } },
    { $group: {
      _id: null, count: { $sum: 1 },
      netInvoiced: { $sum: { $subtract: ['$totalAmount', { $ifNull: ['$returned.creditsAndRefunds', 0] }] } },
      netPayments: { $sum: { $subtract: [
        { $add: [{ $ifNull: ['$paidAmount', 0] }, { $ifNull: ['$allocation.received', 0] }] }, { $ifNull: ['$returned.refunds', 0] }
      ] } },
      outstanding: { $sum: { $max: [0, { $subtract: [{ $ifNull: ['$dueAmount', 0] }, { $ifNull: ['$allocation.applied', 0] }] }] } }
    } }
  ], { maxTimeMS: 7_000 }).toArray();
  return {
    netInvoiced: money(new Decimal(amount(totals?.netInvoiced))), netPayments: money(new Decimal(amount(totals?.netPayments))),
    outstanding: money(new Decimal(amount(totals?.outstanding))), count: Number(totals?.count || 0)
  };
}

async function readPeriod(database: Db, period: { start: Date; endExclusive: Date }, divisionIds: string[], locationId: string, user: OverviewUser, financial: boolean, ownSales: boolean, includeDetails = true, purchaseDestination?: PurchaseDestination) {
  const result = zeroPeriod();
  if (!financial) return result;
  const salesMatch: Document = { status: { $ne: 'void' }, void: { $ne: true }, divisionId: { $in: divisionIds }, occurredAt: { $gte: period.start, $lt: period.endExclusive } };
  if (locationId) salesMatch.locationId = locationId;
  if (ownSales) salesMatch.createdByUserId = user.id;
  const purchaseMatch: Document = { status: { $ne: 'void' }, void: { $ne: true }, divisionId: { $in: divisionIds }, occurredAt: { $gte: period.start, $lt: period.endExclusive } };
  if (locationId) purchaseMatch.locationId = locationId;

  const itemDiscountTotal = { $reduce: { input: { $ifNull: ['$items', []] }, initialValue: 0, in: { $add: ['$$value', { $ifNull: ['$$this.discountAmount', 0] }] } } };
  const salesFacets: Record<string, Document[]> = {
    total: [{ $group: { _id: null, amount: { $sum: '$totalAmount' }, count: { $sum: 1 }, discounts: { $sum: { $cond: [{ $gt: [{ $size: { $ifNull: ['$items', []] } }, 0] }, itemDiscountTotal, { $ifNull: ['$discountAmount', 0] }] } } } }]
  };
  const purchaseFacets: Record<string, Document[]> = { total: [{ $group: { _id: null, amount: { $sum: '$totalAmount' }, count: { $sum: 1 } } }] };
  if (includeDetails) {
    salesFacets.divisions = [{ $group: { _id: '$divisionId', amount: { $sum: '$totalAmount' }, count: { $sum: 1 } } }];
    salesFacets.days = [{ $group: { _id: { $dateToString: { format: '%Y-%m-%d', date: '$occurredAt', timezone: 'Asia/Colombo' } }, amount: { $sum: '$totalAmount' } } }, { $sort: { _id: 1 } }];
    salesFacets.products = [{ $match: { serviceJobId: { $exists: false } } }, { $unwind: '$items' }, { $group: { _id: '$items.productId', name: { $first: '$items.name' }, quantity: { $sum: '$items.quantity' }, sales: { $sum: '$items.netAmount' } } }, { $sort: { sales: -1 } }, { $limit: 5 }];
    purchaseFacets.days = [{ $group: { _id: { $dateToString: { format: '%Y-%m-%d', date: '$occurredAt', timezone: 'Asia/Colombo' } }, amount: { $sum: '$totalAmount' } } }, { $sort: { _id: 1 } }];
  }
  if (includeDetails && divisionIds.length === 1 && divisionIds[0] === 'aquarium-shop') {
    salesFacets.shopTypes = [...shopSaleClassificationStages(),
      { $group: { _id: '$reportSaleType', amount: { $sum: '$totalAmount' }, count: { $sum: 1 } } }];
  }
  const salesPipeline: Document[] = [{ $match: salesMatch }, { $facet: salesFacets }];
  const purchasePipeline: Document[] = [{ $match: purchaseMatch }, { $facet: purchaseFacets }];
  const [salesRows, purchaseRows, destination] = await Promise.all([
    database.collection('sales').aggregate(salesPipeline, { maxTimeMS: 7_000 }).toArray(),
    purchaseDestination ? Promise.resolve([]) : database.collection('purchases').aggregate(purchasePipeline, { maxTimeMS: 7_000 }).toArray(),
    purchaseDestination ? readDestinationPurchases(database, period, purchaseDestination) : Promise.resolve(null)
  ]);
  const salesFacet = (salesRows[0] || {}) as Document;
  if (salesFacets.shopTypes) result.shopSalesByType = shopSalesBreakdown(Array.isArray(salesFacet.shopTypes) ? salesFacet.shopTypes : []);
  const purchaseFacet = (purchaseRows[0] || {}) as Document;
  const salesTotals = Array.isArray(salesFacet.total) ? (salesFacet.total[0] || {}) as Document : {};
  const purchaseTotals = Array.isArray(purchaseFacet.total) ? (purchaseFacet.total[0] || {}) as Document : {};
  const salesAmount = new Decimal(amount(salesTotals.amount));
  const salesCount = Number(salesTotals.count || 0);
  result.salesAmount = money(salesAmount);
  result.salesCount = salesCount;
  result.salesDiscounts = money(new Decimal(amount(salesTotals.discounts)));
  result.averageInvoice = money(salesCount ? salesAmount.div(salesCount) : new Decimal(0));
  result.purchaseAmount = destination?.amount ?? money(new Decimal(amount(purchaseTotals.amount)));
  result.purchaseCount = destination?.count ?? Number(purchaseTotals.count || 0);
  result.purchaseActivity = destination?.latest;
  if (includeDetails) {
    result.salesByDivision = Object.fromEntries((Array.isArray(salesFacet.divisions) ? salesFacet.divisions as Document[] : []).map(row => [String(row._id), { amount: money(new Decimal(amount(row.amount))), count: Number(row.count || 0) }]));
    result.daily = mergeDaily(Array.isArray(salesFacet.days) ? salesFacet.days as Document[] : [], destination?.days ?? (Array.isArray(purchaseFacet.days) ? purchaseFacet.days as Document[] : []));
    result.products = (Array.isArray(salesFacet.products) ? salesFacet.products as Document[] : []).map(row => ({ id: String(row._id || ''), name: String(row.name || 'Product'), quantity: amount(row.quantity), sales: money(new Decimal(amount(row.sales))) }));
  }
  return result;
}

function mergeDaily(sales: Document[], purchases: Document[]) {
  const days = new Map<string, { sales: Decimal; purchases: Decimal }>();
  for (const row of sales) days.set(String(row._id), { sales: new Decimal(amount(row.amount)), purchases: new Decimal(0) });
  for (const row of purchases) {
    const key = String(row._id), current = days.get(key) || { sales: new Decimal(0), purchases: new Decimal(0) };
    current.purchases = new Decimal(amount(row.amount)); days.set(key, current);
  }
  return [...days.entries()].sort(([left], [right]) => left.localeCompare(right)).map(([date, row]) => ({ date, sales: money(row.sales), purchases: money(row.purchases) }));
}

export async function loadOverviewSummary(database: Db, user: OverviewUser, query: OverviewQuery, now = new Date()): Promise<OverviewSummary> {
  const parsed = parseOverviewRange(query.from, query.to, now);
  if (!parsed) throw new Error('OVERVIEW_DATE_RANGE_INVALID');
  const divisionScope = allowedDivisions[user.role] || [];
  const divisionRows = await database.collection<{ id: string; name: string; active: boolean }>('divisions')
    .find({ active: true, id: { $in: divisionScope } }, { projection: { _id: 0, id: 1, name: 1 }, sort: { id: 1 } }).toArray();
  const divisions: OverviewDivisionOption[] = divisionRows.map(row => ({ id: row.id, name: row.name }));
  const divisionIds = divisions.map(row => row.id);
  if (query.divisionId && !divisionIds.includes(query.divisionId)) throw new Error('OVERVIEW_DIVISION_FORBIDDEN');
  const selectedDivisionIds = query.divisionId ? [query.divisionId] : divisionIds;
  const financial = hasPermission(user.role, 'reports.read') && hasPermission(user.role, 'accounting.read');
  const inventory = hasPermission(user.role, 'inventory.read');
  const farm = hasPermission(user.role, 'farm.manage') && selectedDivisionIds.includes('fish-farm');
  const service = hasPermission(user.role, 'service.manage') && selectedDivisionIds.includes('aquarium-service');
  const locations: OverviewLocationOption[] = [];
  if (inventory) {
    const rows = await database.collection<{ id: string; name: string; divisionIds: string[]; active: boolean }>('inventory_locations')
      .find({ active: true, divisionIds: { $in: selectedDivisionIds } }, { projection: { _id: 0, id: 1, name: 1, divisionIds: 1 }, sort: { name: 1 } }).toArray();
    const fullLocationAccess = user.role === 'owner' || user.role === 'manager';
    for (const row of rows) {
      const rowDivisions = Array.isArray(row.divisionIds) ? row.divisionIds.map(String) : [];
      if (fullLocationAccess || (rowDivisions.length === 1 && rowDivisions.some(id => selectedDivisionIds.includes(id)))) locations.push({ id: row.id, name: row.name, divisionIds: rowDivisions });
    }
  }
  if (query.locationId && !locations.some(location => location.id === query.locationId)) throw new Error('OVERVIEW_LOCATION_FORBIDDEN');
  const selectedLocationIds = query.locationId ? [query.locationId] : locations.filter(row => query.divisionId !== 'aquarium-shop' || row.id === 'aquarium-shop').map(row => row.id);
  const locationFilter = query.locationId || '';
  const selectedSalesDivisions = selectedDivisionIds.filter(id => (id === 'aquarium-shop' || id === 'aquarium-service') && (!query.locationId || locations.some(location => location.id === query.locationId && location.divisionIds.includes(id))));
  const ownSales = !hasPermission(user.role, 'sales.read.all') && hasPermission(user.role, 'sales.read.own');

  const divisionForPerformance = expenseDivisionSchema.safeParse(query.divisionId);
  const purchaseDestination = query.divisionId || locationFilter ? { divisionId: query.divisionId || undefined, locationId: locationFilter || undefined } : undefined;
  const [divisionPerformance, current, previous, productCount, customerCount, supplierCount, stockRollup, stockByLocation, balanceRows, tankRows, batchRows, farmEvents, serviceRows, openSessions, saleActivity, purchaseActivity, farmActivity, serviceActivity] = await Promise.all([
    financial && !locationFilter && divisionForPerformance.success ? readDivisionPerformance(database, divisionForPerformance.data, parsed).catch(() => null) : Promise.resolve(null),
    readPeriod(database, parsed, selectedSalesDivisions, locationFilter, user, financial, ownSales, true, purchaseDestination),
    readPeriod(database, { start: parsed.previousStart, endExclusive: parsed.previousEndExclusive }, selectedSalesDivisions, locationFilter, user, financial, ownSales, false, purchaseDestination),
    hasPermission(user.role, 'products.read') ? database.collection('products').countDocuments({ active: true }, { maxTimeMS: 5_000 }) : Promise.resolve(null),
    hasPermission(user.role, 'customers.read') ? database.collection('customers').countDocuments({ active: true }, { maxTimeMS: 5_000 }) : Promise.resolve(null),
    hasPermission(user.role, 'suppliers.manage') ? database.collection('suppliers').countDocuments({ active: true }, { maxTimeMS: 5_000 }) : Promise.resolve(null),
    inventory && selectedLocationIds.length ? database.collection('products').aggregate([
      { $match: { active: true, trackStock: { $ne: false } } },
      { $lookup: { from: 'stock_balances', localField: 'id', foreignField: 'productId', pipeline: [
        { $match: { locationId: { $in: selectedLocationIds } } },
        { $group: { _id: null, onHand: { $sum: '$onHand' }, reserved: { $sum: '$reserved' }, allocated: { $sum: { $ifNull: ['$offlineAllocated', 0] } } } }
      ], as: 'stock' } },
      { $set: { stock: { $first: '$stock' } } },
      { $set: { available: { $max: [0, { $subtract: [{ $ifNull: ['$stock.onHand', 0] }, { $add: [{ $ifNull: ['$stock.reserved', 0] }, { $ifNull: ['$stock.allocated', 0] }] }] }] } } },
      { $group: {
        _id: null, tracked: { $sum: 1 },
        low: { $sum: { $cond: [{ $and: [{ $gt: [{ $ifNull: ['$minimumStock', 0] }, 0] }, { $lte: ['$available', { $ifNull: ['$minimumStock', 0] }] }] }, 1, 0] } },
        out: { $sum: { $cond: [{ $lte: ['$available', 0] }, 1, 0] } }
      } }
    ], { maxTimeMS: 7_000 }).toArray() : Promise.resolve([]),
    inventory && hasPermission(user.role, 'accounting.read') && selectedLocationIds.length ? database.collection('stock_balances').aggregate([
      { $match: { locationId: { $in: selectedLocationIds } } },
      { $lookup: { from: 'products', localField: 'productId', foreignField: 'id', as: 'product' } },
      { $unwind: '$product' },
      // Archive does not remove physical stock or write off its value.
      { $group: { _id: '$locationId', value: { $sum: '$stockValue' } } }
    ], { maxTimeMS: 7_000 }).toArray() : Promise.resolve([]),
    financial ? Promise.all([
      database.collection('customer_balances').aggregate([{ $group: { _id: null, balance: { $sum: '$balance' }, advance: { $sum: '$advance' } } }], { maxTimeMS: 7_000 }).toArray(),
      database.collection('supplier_balances').aggregate([{ $group: { _id: null, balance: { $sum: '$balance' }, advance: { $sum: '$advance' } } }], { maxTimeMS: 7_000 }).toArray()
    ]) : Promise.resolve([[], []]),
    farm ? database.collection('farm_tanks').aggregate([{ $match: { divisionId: 'fish-farm', status: 'active' } }, { $group: { _id: null, count: { $sum: 1 }, fish: { $sum: '$currentFishCount' } } }], { maxTimeMS: 5_000 }).toArray() : Promise.resolve([]),
    farm ? database.collection('fish_batches').aggregate([{ $match: { divisionId: 'fish-farm', occurredAt: { $gte: parsed.start, $lt: parsed.endExclusive } } }, { $group: { _id: null, count: { $sum: 1 }, produced: farmQuantity('producedQuantity') } }], { maxTimeMS: 5_000 }).toArray() : Promise.resolve([]),
    farm ? database.collection('farm_events').aggregate([{ $match: { divisionId: 'fish-farm', type: 'mortality', occurredAt: { $gte: parsed.start, $lt: parsed.endExclusive } } }, { $group: { _id: null, count: { $sum: 1 }, quantity: farmQuantity('quantity') } }], { maxTimeMS: 5_000 }).toArray() : Promise.resolve([]),
    service ? database.collection('service_jobs').aggregate([
      { $match: { divisionId: 'aquarium-service', ...(user.role === 'service_technician' ? { assignedTechnicianId: user.id } : {}) } },
      { $facet: {
        open: [{ $match: serviceDashboardFilter('open', now) }, { $count: 'count' }],
        overdue: [{ $match: serviceDashboardFilter('overdue', now) }, { $count: 'count' }],
        upcoming: [{ $match: serviceDashboardFilter('upcoming', now) }, { $count: 'count' }]
      } }
    ], { maxTimeMS: 5_000 }).toArray() : Promise.resolve([]),
    hasPermission(user.role, 'sales.create') || financial ? database.collection('cash_sessions').countDocuments({ status: 'open', divisionId: { $in: selectedDivisionIds }, ...(user.role === 'cashier' ? { cashierUserId: user.id } : {}) }, { maxTimeMS: 5_000 }) : Promise.resolve(null),
    financial && selectedSalesDivisions.length ? database.collection('sales').find({ status: { $ne: 'void' }, void: { $ne: true }, divisionId: { $in: selectedSalesDivisions }, occurredAt: { $gte: parsed.start, $lt: parsed.endExclusive }, ...(locationFilter ? { locationId: locationFilter } : {}), ...(ownSales ? { createdByUserId: user.id } : {}) }, { projection: { _id: 0, id: 1, invoiceNumber: 1, customerName: 1, totalAmount: 1, createdByUserId: 1, occurredAt: 1, divisionId: 1 }, sort: { occurredAt: -1 }, limit: 8, maxTimeMS: 5_000 }).toArray() : Promise.resolve([]),
    financial && !purchaseDestination ? database.collection('purchases').find({ status: { $ne: 'void' }, void: { $ne: true }, divisionId: { $in: selectedDivisionIds }, occurredAt: { $gte: parsed.start, $lt: parsed.endExclusive }, ...(locationFilter ? { locationId: locationFilter } : {}) }, { projection: { _id: 0, id: 1, purchaseNumber: 1, supplierName: 1, divisionId: 1, totalAmount: 1, createdByUserId: 1, occurredAt: 1 }, sort: { occurredAt: -1 }, limit: 8, maxTimeMS: 5_000 }).toArray() : Promise.resolve([]),
    farm ? database.collection('farm_events').find({ divisionId: 'fish-farm', occurredAt: { $gte: parsed.start, $lt: parsed.endExclusive } }, { projection: { _id: 0, id: 1, type: 1, quantity: 1, species: 1, createdByUserId: 1, occurredAt: 1 }, sort: { occurredAt: -1 }, limit: 8, maxTimeMS: 5_000 }).toArray() : Promise.resolve([]),
    service ? database.collection('service_jobs').find({ divisionId: 'aquarium-service', ...(user.role === 'service_technician' ? { assignedTechnicianId: user.id } : {}), createdAt: { $gte: parsed.start, $lt: parsed.endExclusive } }, { projection: { _id: 0, id: 1, jobNumber: 1, customerName: 1, serviceType: 1, status: 1, createdByUserId: 1, scheduledAt: 1, createdAt: 1 }, sort: { createdAt: -1 }, limit: 8, maxTimeMS: 5_000 }).toArray() : Promise.resolve([])
  ]);

  const balancePair = balanceRows as [Document[], Document[]];
  const customerBalance = (balancePair[0]?.[0] || {}) as Document;
  const supplierBalance = (balancePair[1]?.[0] || {}) as Document;
  const stock = (stockRollup[0] || {}) as Document;
  const tanks = (tankRows[0] || {}) as Document;
  const batches = (batchRows[0] || {}) as Document;
  const mortalities = (farmEvents[0] || {}) as Document;
  const serviceMetrics = (serviceRows[0] || {}) as Document;
  const locationValues = new Map((stockByLocation as Document[]).map(row => [String(row._id), new Decimal(amount(row.value))]));
  const userIds = [...new Set([...saleActivity, ...(current.purchaseActivity ?? purchaseActivity), ...farmActivity, ...serviceActivity].map(row => String(row.createdByUserId || '')).filter(Boolean))];
  const users = userIds.length ? await database.collection('users').find({ id: { $in: userIds }, active: true }, { projection: { _id: 0, id: 1, name: 1 }, maxTimeMS: 5_000 }).toArray() : [];
  const names = new Map(users.map(row => [String(row.id), String(row.name || 'Staff')]));
  const activity: OverviewSummary['activity'] = [
    ...saleActivity.map(row => ({ id: `sale:${String(row.id)}`, kind: 'sale' as const, reference: String(row.invoiceNumber || 'Sale'), summary: String(row.customerName || 'Walk-in sale'), divisionId: String(row.divisionId || 'aquarium-shop'), employee: names.get(String(row.createdByUserId || '')) || 'Staff', amount: amount(row.totalAmount), occurredAt: iso(row.occurredAt), href: `/dashboard/sales/${String(row.id)}` })),
    ...(current.purchaseActivity ?? purchaseActivity).map(row => ({ id: `purchase:${String(row.id)}`, kind: 'purchase' as const, reference: String(row.purchaseNumber || 'Purchase'), summary: String(row.supplierName || 'Goods received'), divisionId: String(row.divisionId || ''), employee: names.get(String(row.createdByUserId || '')) || 'Staff', amount: amount(row.totalAmount), occurredAt: iso(row.occurredAt), href: `/dashboard/purchases/${String(row.id)}` })),
    ...farmActivity.map(row => ({ id: `farm:${String(row.id)}`, kind: 'farm' as const, reference: String(row.type || 'Farm record').replaceAll('_', ' '), summary: `${String(row.species || 'Farm')} · ${amount(row.quantity)}`, divisionId: 'fish-farm', employee: names.get(String(row.createdByUserId || '')) || 'Staff', amount: null, occurredAt: iso(row.occurredAt), href: '/dashboard/farm' })),
    ...serviceActivity.map(row => ({ id: `service:${String(row.id)}`, kind: 'service' as const, reference: String(row.jobNumber || 'Service job'), summary: `${String(row.serviceType || 'Service')} · ${String(row.status || 'pending').replaceAll('_', ' ')}`, divisionId: 'aquarium-service', employee: names.get(String(row.createdByUserId || '')) || 'Staff', amount: null, occurredAt: iso(row.createdAt), href: '/dashboard/service' }))
  ].sort((left, right) => right.occurredAt.localeCompare(left.occurredAt)).slice(0, 12);

  const serviceFinance = financial && selectedSalesDivisions.includes('aquarium-service')
    ? await readServiceFinancialSnapshot(database, { occurredAt: { $gte: parsed.start, $lt: parsed.endExclusive },
        ...(locationFilter ? { locationId: locationFilter } : {}), ...(ownSales ? { createdByUserId: user.id } : {}) }) : null;
  const financialSummary = financial ? {
    divisionPerformance,
    salesAmount: current.salesAmount,
    shopSalesIncluded: selectedSalesDivisions.length > 0,
    salesCount: current.salesCount,
    salesByDivision: current.salesByDivision,
    ...(current.shopSalesByType ? { shopSalesByType: current.shopSalesByType } : {}),
    serviceFinance,
    salesDiscounts: current.salesDiscounts,
    averageInvoice: current.averageInvoice,
    purchaseAmount: current.purchaseAmount,
    purchaseCount: current.purchaseCount,
    customerReceivables: money(new Decimal(amount(customerBalance.balance))),
    customerAdvances: money(new Decimal(amount(customerBalance.advance))),
    supplierPayables: money(new Decimal(amount(supplierBalance.balance))),
    supplierAdvances: money(new Decimal(amount(supplierBalance.advance))),
    inventoryValue: inventory && hasPermission(user.role, 'accounting.read') && selectedLocationIds.length ? money([...locationValues.values()].reduce((sum, value) => sum.plus(value), new Decimal(0))) : null,
    previous: { salesAmount: previous.salesAmount, salesCount: previous.salesCount, purchaseAmount: previous.purchaseAmount, purchaseCount: previous.purchaseCount }
  } : null;

  return {
    generatedAt: now.toISOString(), range: parsed.range, previousRange: parsed.previous,
    filters: { divisionId: query.divisionId || '', locationId: query.locationId || '' }, divisions, locations,
    permissions: { financial, inventory, farm, service },
    financial: financialSummary,
    operations: {
      productCount, customerCount, supplierCount,
      trackedProductCount: inventory && selectedLocationIds.length ? Number(stock.tracked || 0) : null,
      lowStockCount: inventory && selectedLocationIds.length ? Number(stock.low || 0) : null,
      outOfStockCount: inventory && selectedLocationIds.length ? Number(stock.out || 0) : null,
      inventoryValueByLocation: inventory && hasPermission(user.role, 'accounting.read') ? locations.filter(location => selectedLocationIds.includes(location.id)).map(location => ({ locationId: location.id, name: location.name, value: money(locationValues.get(location.id) || new Decimal(0)) })) : [],
      openCashSessions: openSessions,
      farm: farm ? { activeTanks: Number(tanks.count || 0), liveFish: Number(tanks.fish || 0), batches: Number(batches.count || 0), produced: amount(batches.produced), mortalities: Number(mortalities.count || 0), mortalityQuantity: amount(mortalities.quantity) } : null,
      service: service ? { openJobs: Number(serviceMetrics.open?.[0]?.count ?? 0), overdueJobs: Number(serviceMetrics.overdue?.[0]?.count ?? 0), upcomingJobs: Number(serviceMetrics.upcoming?.[0]?.count ?? 0) } : null
    },
    trends: current.daily,
    topProducts: current.products,
    activity
  };
}

export function overviewDivisionScope(role: string) {
  return [...(allowedDivisions[role] || [])];
}

export function previousOverviewRange(from: string, to: string): OverviewRange | null {
  const parsed = parseOverviewRange(from, to);
  return parsed?.previous || null;
}
