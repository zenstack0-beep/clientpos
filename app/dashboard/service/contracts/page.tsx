import Link from 'next/link';
import { pagination, type PageQuery } from '@/lib/pagination';
import { ListPagination } from '@/app/dashboard/list-pagination';
import { ChevronLeft } from 'lucide-react';
import { requireUser } from '@/lib/auth/current-user';
import { hasPermission } from '@/lib/auth/permissions';
import { ServiceContractWorkspace, type ServiceContractRow, type ContractLocationOption, type ServiceEmployeeOption, type ServiceContractEventRow } from './contract-workspace';
import { ServiceSectionTabs } from '../service-section-tabs';
import styles from '../service-dashboard.module.css';

export const dynamic = 'force-dynamic';
const isAdministrator = (role: string) => role === 'owner' || role === 'manager';
const iso = (value: unknown) => value instanceof Date ? value.toISOString() : undefined;

export default async function ServiceContractsPage({ searchParams }: { searchParams: Promise<PageQuery> }) {
  const { user, database } = await requireUser();
  if (!hasPermission(user.role, 'service.manage') || !isAdministrator(user.role)) return <section className="offline-page"><h1>Access denied</h1><p>Only service managers and owners can manage contracts.</p><Link href="/dashboard/service">Back to service</Link></section>;
  const params = await searchParams;
  const paging = pagination(params.page, await database.collection('service_contracts').countDocuments({}), 12);
  const [locations, employees, contracts] = await Promise.all([
    database.collection('service_locations').find({ active: true }, { projection: { _id: 0, id: 1, customerId: 1, customerName: 1, name: 1, address: 1 }, sort: { customerName: 1, name: 1, id: 1 } }).toArray(),
    database.collection('users').find({ active: true, role: { $in: ['owner', 'manager', 'service_technician'] } }, { projection: { _id: 0, id: 1, name: 1, role: 1 }, sort: { name: 1 }, limit: 100 }).toArray(),
    database.collection('service_contracts').find({}, { projection: { _id: 0, id: 1, contractNumber: 1, customerId: 1, customerName: 1, serviceLocationId: 1, serviceLocationName: 1, serviceAddress: 1, monthlyFee: 1, billingFrequency: 1, billingDay: 1, startDate: 1, endDate: 1, serviceFrequency: 1, assignedEmployeeId: 1, assignedEmployeeName: 1, paymentTerms: 1, status: 1, isCurrent: 1, revision: 1, suspendedAt: 1, suspensionReason: 1, cancelledAt: 1, cancellationReason: 1, createdAt: 1, updatedAt: 1 }, sort: { startDate: -1, createdAt: -1, id: 1 }, skip: paging.offset, limit: paging.pageSize }).toArray()
  ]);
  const contractIds = contracts.map(row => String(row.id));
  const events = contractIds.length ? await database.collection('service_contract_events').find({ contractId: { $in: contractIds } }, { projection: { _id: 0, id: 1, contractId: 1, eventType: 1, actorName: 1, summary: 1, reason: 1, occurredAt: 1 }, sort: { occurredAt: -1 }, limit: 500 }).toArray() : [];
  const locationRows: ContractLocationOption[] = locations.map(row => ({ id: String(row.id), customerId: String(row.customerId), customerName: String(row.customerName), name: String(row.name), address: String(row.address) }));
  const employeeRows: ServiceEmployeeOption[] = employees.map(row => ({ id: String(row.id), name: String(row.name), role: String(row.role) }));
  const contractRows: ServiceContractRow[] = contracts.map(row => ({
    id: String(row.id), contractNumber: String(row.contractNumber), customerId: String(row.customerId), customerName: String(row.customerName),
    serviceLocationId: String(row.serviceLocationId), serviceLocationName: String(row.serviceLocationName), serviceAddress: String(row.serviceAddress),
    monthlyFee: String(row.monthlyFee), billingFrequency: String(row.billingFrequency) as ServiceContractRow['billingFrequency'], billingDay: Number(row.billingDay),
    startDate: String(row.startDate), ...(typeof row.endDate === 'string' ? { endDate: row.endDate } : {}), serviceFrequency: String(row.serviceFrequency) as ServiceContractRow['serviceFrequency'],
    ...(typeof row.assignedEmployeeId === 'string' ? { assignedEmployeeId: row.assignedEmployeeId } : {}), ...(typeof row.assignedEmployeeName === 'string' ? { assignedEmployeeName: row.assignedEmployeeName } : {}),
    paymentTerms: String(row.paymentTerms), status: String(row.status) as ServiceContractRow['status'], isCurrent: Boolean(row.isCurrent), revision: Number(row.revision || 1),
    ...(typeof row.suspensionReason === 'string' ? { suspensionReason: row.suspensionReason } : {}), createdAt: iso(row.createdAt) || new Date(0).toISOString()
  }));
  const eventRows: ServiceContractEventRow[] = events.map(row => ({ id: String(row.id), contractId: String(row.contractId), eventType: String(row.eventType), actorName: String(row.actorName), summary: String(row.summary), ...(typeof row.reason === 'string' ? { reason: row.reason } : {}), occurredAt: iso(row.occurredAt) || new Date(0).toISOString() }));
  return <div className="dashboard-shell"><section className={`dashboard-main ${styles.workspace}`}><div className="page-back"><Link href="/dashboard/service"><ChevronLeft size={15}/> Aquarium service</Link></div><header className="dashboard-top"><h1>Service contracts</h1><span className="user-chip">{user.name}</span></header><ServiceSectionTabs active="contracts"/><div className="module-intro"><div><p className="eyebrow">RECURRING SERVICE</p><h2>Monthly service agreements</h2><p>Contract fees and service frequency are recorded here. Invoice generation and tax posting are not enabled.</p></div></div><ServiceContractWorkspace key={paging.page} initialContracts={contractRows} initialEvents={eventRows} locations={locationRows} employees={employeeRows}/><ListPagination pathname="/dashboard/service/contracts" params={params} paging={paging} label="Service agreements" /></section></div>;
}
