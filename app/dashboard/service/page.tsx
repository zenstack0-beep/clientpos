import { Suspense } from 'react';
import { parseOverviewRange } from "@/modules/dashboard/date-range";
import { ModuleDashboard } from '../overview/module-dashboard';
import { readServiceWorklist, serviceWorklistFilter, serviceWorklistPageSize, serviceWorklistStatuses } from '@/lib/service/worklist';
import { pagination, type PageQuery } from '@/lib/pagination';
import { ListPagination } from '@/app/dashboard/list-pagination';
import Link from 'next/link';
import { ChevronLeft, Wrench } from 'lucide-react';
import { requireUser } from '@/lib/auth/current-user';
import { hasPermission } from '@/lib/auth/permissions';
import { decimal } from '@/lib/financial/decimal';
import { serviceMaterialUsageSchema } from '@/lib/validation/service-materials';
import { ServiceWorkspace, type ServiceJobRow, type ServiceEventRow, type ServiceMaterialRow, type ServiceMaterialProduct } from './service-workspace';
import { ServiceSectionTabs } from './service-section-tabs';
import styles from './service-dashboard.module.css';

export const dynamic = 'force-dynamic';

const iso = (value: unknown) => value instanceof Date ? value.toISOString() : undefined;

function publicJob(row: Record<string, unknown>, canViewCosts: boolean): ServiceJobRow {
  const checklist = Array.isArray(row.checklist) ? row.checklist as Array<Record<string, unknown>> : [];
  const acknowledgement = row.customerAcknowledgement && typeof row.customerAcknowledgement === 'object' ? row.customerAcknowledgement as Record<string, unknown> : undefined;
  return {
    id: String(row.id), divisionId: 'aquarium-service', jobNumber: String(row.jobNumber), customerId: String(row.customerId), customerName: String(row.customerName), customerPhone: String(row.customerPhone || ''),
    ...(typeof row.serviceLocationId === 'string' ? { serviceLocationId: row.serviceLocationId } : {}),
    serviceLocationName: String(row.serviceLocationName), serviceAddress: String(row.serviceAddress), serviceType: String(row.serviceType),
    ...(iso(row.scheduledAt) ? { scheduledAt: iso(row.scheduledAt)! } : {}),
    ...(typeof row.assignedTechnicianId === 'string' ? { assignedTechnicianId: row.assignedTechnicianId } : {}),
    ...(typeof row.assignedTechnicianName === 'string' ? { assignedTechnicianName: row.assignedTechnicianName } : {}),
    description: String(row.description || ''), status: String(row.status) as ServiceJobRow['status'],
    ...(canViewCosts ? { materialCostTotal: String(row.materialCostTotal || '0.00') } : {}),
    checklist: checklist.map(item => ({ id: String(item.id), label: String(item.label), completed: Boolean(item.completed) })),
    ...(typeof row.latestNote === 'string' ? { latestNote: row.latestNote } : {}),
    ...(acknowledgement ? { customerAcknowledgementName: String(acknowledgement.name || ''), customerAcknowledgedAt: iso(acknowledgement.acknowledgedAt) } : {}),
    revision: Number(row.revision || 1), createdAt: iso(row.createdAt) || new Date(0).toISOString(), updatedAt: iso(row.updatedAt) || new Date(0).toISOString()
  };
}

export default async function AquariumServicePage({ searchParams }: { searchParams: Promise<PageQuery> }) {
  const { user, database } = await requireUser();
  const params = await searchParams;
  const requestedFrom = typeof params.from === 'string' ? params.from : null;
  const requestedTo = typeof params.to === 'string' ? params.to : null;
  const reportRange = parseOverviewRange(requestedFrom, requestedTo);
  const invalidRange = !reportRange && Boolean(requestedFrom || requestedTo);
  if (!hasPermission(user.role, 'service.manage')) return <section className="offline-page"><h1>Access denied</h1><p>Your role cannot manage aquarium service jobs.</p><Link href="/dashboard">Back to overview</Link></section>;
  const technicianScope = user.role === 'service_technician' ? { assignedTechnicianId: user.id } : {};
  const query = readServiceWorklist(params);
  const collection = database.collection('service_jobs');
  const jobFilter = { divisionId: 'aquarium-service', ...technicianScope, ...serviceWorklistFilter(query, new Date()) };
  const paging = pagination(params.page, await collection.countDocuments(jobFilter), serviceWorklistPageSize);
  const status = query.status;
  const canViewCosts = hasPermission(user.role, 'accounting.read');
  const [customers, technicians, jobs, locations] = await Promise.all([
    hasPermission(user.role, 'customers.read') ? database.collection('customers').find({ active: true }, { projection: { _id: 0, id: 1, name: 1, phone: 1 }, sort: { name: 1, id: 1 } }).toArray() : Promise.resolve([]),
    database.collection('users').find(user.role === 'service_technician' ? { id: user.id, active: true } : { active: true, role: { $in: ['owner', 'manager', 'service_technician'] } }, { projection: { _id: 0, id: 1, name: 1, role: 1 }, sort: { name: 1 }, limit: 100 }).toArray(),
    collection.find(jobFilter, { projection: { _id: 0, id: 1, jobNumber: 1, customerId: 1, customerName: 1, customerPhone: 1, serviceLocationId: 1, serviceLocationName: 1, serviceAddress: 1, serviceType: 1, scheduledAt: 1, assignedTechnicianId: 1, assignedTechnicianName: 1, description: 1, checklist: 1, status: 1, latestNote: 1, customerAcknowledgement: 1, revision: 1, materialCostTotal: 1, createdAt: 1, updatedAt: 1 }, sort: status === 'upcoming' ? { scheduledAt: 1, createdAt: -1, id: 1 } : status === 'overdue' ? { scheduledAt: -1, createdAt: -1, id: 1 } : { createdAt: -1, id: 1 }, skip: paging.offset, limit: paging.pageSize }).toArray(),
    ['owner', 'manager'].includes(user.role) ? database.collection('service_locations').find({ active: true }, { projection: { _id: 0, id: 1, customerId: 1, customerName: 1, name: 1, address: 1 }, sort: { customerName: 1, name: 1, id: 1 } }).toArray() : Promise.resolve([])
  ]);
  const rows = jobs.map(row => publicJob(row as Record<string, unknown>, canViewCosts));
  const [events, materialRecords] = rows.length ? await Promise.all([
    database.collection('service_job_events').find({ divisionId: 'aquarium-service', jobId: { $in: rows.map(row => row.id) }, ...technicianScope }, { projection: { _id: 0, id: 1, jobId: 1, eventType: 1, actorName: 1, status: 1, summary: 1, note: 1, occurredAt: 1 }, sort: { occurredAt: -1 }, limit: 300 }).toArray(),
    database.collection('service_material_issues').find({ divisionId: 'aquarium-service', jobId: { $in: rows.map(row => row.id) } }, { projection: { _id: 0, id: 1, jobId: 1, jobNumber: 1, productId: 1, productName: 1, sku: 1, unitId: 1, unitName: 1, quantity: 1, usageKind: 1, totalCost: 1, status: 1, occurredAt: 1 }, sort: { occurredAt: -1 }, limit: 500 }).toArray()
  ]) : [[], []];
  const safeEvents: ServiceEventRow[] = events.map(row => ({ id: String(row.id), jobId: String(row.jobId), divisionId: 'aquarium-service', eventType: String(row.eventType), actorName: String(row.actorName || 'Staff'), status: String(row.status), summary: String(row.summary), ...(typeof row.note === 'string' ? { note: row.note } : {}), occurredAt: iso(row.occurredAt) || new Date(0).toISOString() }));
  const safeMaterials: ServiceMaterialRow[] = materialRecords.map(row => ({
    id: String(row.id), jobId: String(row.jobId), jobNumber: String(row.jobNumber), productId: String(row.productId), productName: String(row.productName),
    sku: String(row.sku), unitId: String(row.unitId), unitName: String(row.unitName), quantity: String(row.quantity), status: String(row.status),
    occurredAt: iso(row.occurredAt) || new Date(0).toISOString(), usageKind: serviceMaterialUsageSchema.safeParse(row.usageKind).data,
    ...(canViewCosts ? { totalCost: String(row.totalCost || '0.00') } : {})
  }));
  const inventoryLocation = await database.collection('inventory_locations').findOne({ id: 'aquarium-service', active: true, divisionIds: 'aquarium-service' }, { projection: { _id: 0, id: 1 } });
  const [stockBalances, catalog] = inventoryLocation ? await Promise.all([
    database.collection('stock_balances').find({ locationId: 'aquarium-service' }, { projection: { _id: 0, productId: 1, onHand: 1, reserved: 1, offlineAllocated: 1 }, limit: 1000 }).toArray(),
    database.collection<{ _id: string; units: Array<{ id: string; name: string; precision: number }> }>('catalog_config').findOne({ _id: 'main' }, { projection: { units: 1 } })
  ]) : [[], null];
  const balancesByProduct = new Map(stockBalances.map(row => [String(row.productId), row]));
  const stockProductIds = [...balancesByProduct.entries()].filter(([, balance]) => decimal(String(balance.onHand || '0')).minus(String(balance.reserved || '0')).minus(String(balance.offlineAllocated || '0')).isPositive()).map(([id]) => id);
  const productRows = stockProductIds.length ? await database.collection('products').find({ id: { $in: stockProductIds }, active: true, trackStock: true }, { projection: { _id: 0, id: 1, name: 1, sku: 1, unitId: 1 }, sort: { name: 1 }, limit: 500 }).toArray() : [];
  const unitById = new Map((catalog?.units || []).map(unit => [unit.id, unit]));
  const serviceMaterialProducts: ServiceMaterialProduct[] = productRows.flatMap(product => {
    const unit = unitById.get(String(product.unitId));
    const balance = balancesByProduct.get(String(product.id));
    if (!unit || !balance) return [];
    const available = decimal(String(balance.onHand || '0')).minus(String(balance.reserved || '0')).minus(String(balance.offlineAllocated || '0'));
    return available.isPositive() ? [{ id: String(product.id), name: String(product.name), sku: String(product.sku), unitId: unit.id, unitName: unit.name, precision: unit.precision, available: available.toFixed(unit.precision) }] : [];
  });
  const safeCustomers = customers.map(row => ({ id: String(row.id), name: String(row.name), phone: String(row.phone || '') }));
  const safeTechnicians = technicians.map(row => ({ id: String(row.id), name: String(row.name), role: String(row.role) }));
  const safeLocationRows = locations.map(row => ({ id: String(row.id), customerId: String(row.customerId), customerName: String(row.customerName), name: String(row.name), address: String(row.address) }));
  const activeCustomerIds = new Set(safeCustomers.map(customer => customer.id));
  const safeLocations = safeLocationRows.filter(location => activeCustomerIds.has(location.customerId));
  return <div className="dashboard-shell"><section className={`dashboard-main ${styles.workspace}`}><div className="page-back"><Link href="/dashboard"><ChevronLeft size={15}/> Overview</Link></div><header className="dashboard-top"><h1>Aquarium service</h1><span className="user-chip">{user.name}</span></header><div className={styles.overview}><Suspense fallback={null}>{invalidRange && <p className="form-error" role="alert">Choose a valid date range of up to 366 days. Showing today instead.</p>}<ModuleDashboard database={database} user={user} divisionId="aquarium-service" from={reportRange?.range.from} to={reportRange?.range.to}/></Suspense></div>{(user.role === 'owner' || user.role === 'manager') && <ServiceSectionTabs active="jobs"/>}<div className="module-intro"><div className="module-icon"><Wrench size={20}/></div><div><p className="eyebrow">SERVICE OPERATIONS</p><h2>Jobs and technician schedule</h2><p>Schedule work against shared customer records, track technician progress, and keep an append-only job history.</p></div>{user.role === 'service_technician' && <Link className="outline-button" href="/dashboard/service/calendar">My calendar</Link>}</div><section className="form-panel service-worklist-toolbar" aria-label="Filter service jobs">
    <form action="/dashboard/service" method="get">
      <label>Search service jobs<input type="search" name="q" defaultValue={query.search} maxLength={80} placeholder="Job number, customer, site or technician"/></label>
      <label>Status<select name="status" defaultValue={status}>{serviceWorklistStatuses.map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></label>
      <button className="outline-button" type="submit">Apply filters</button>
      {(query.search || status !== 'all' || query.jobId) && <Link className="outline-button" href="/dashboard/service">Clear filters</Link>}
    </form>
  </section>
  <ServiceWorkspace key={`${status}:${query.search}:${query.jobId}:${paging.page}`} serverPaged jobCount={paging.total} focusedJobId={query.jobId} paginationControls={<ListPagination pathname="/dashboard/service" params={params} paging={paging} anchor="scheduled-work" label="Service jobs" />} initialJobs={rows} initialEvents={safeEvents} initialMaterials={safeMaterials} materialProducts={serviceMaterialProducts} customers={safeCustomers} technicians={safeTechnicians} locations={safeLocations} userId={user.id} userName={user.name} role={user.role} canViewCosts={canViewCosts}/></section></div>;
}
