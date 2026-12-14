import Link from 'next/link';
import { pagination, type PageQuery } from '@/lib/pagination';
import { ListPagination } from '@/app/dashboard/list-pagination';
import { ChevronLeft } from 'lucide-react';
import { requireUser } from '@/lib/auth/current-user';
import { hasPermission } from '@/lib/auth/permissions';
import { ServiceLocationWorkspace, type ServiceLocationRow } from './location-workspace';
import { ServiceSectionTabs } from '../service-section-tabs';
import styles from '../service-dashboard.module.css';

export const dynamic = 'force-dynamic';
const isAdministrator = (role: string) => role === 'owner' || role === 'manager';
const iso = (value: unknown) => value instanceof Date ? value.toISOString() : new Date(0).toISOString();

export default async function ServiceLocationsPage({ searchParams }: { searchParams: Promise<PageQuery> }) {
  const { user, database } = await requireUser();
  if (!hasPermission(user.role, 'service.manage') || !isAdministrator(user.role)) return <section className="offline-page"><h1>Access denied</h1><p>Only service managers and owners can manage customer locations.</p><Link href="/dashboard/service">Back to service</Link></section>;
  const params = await searchParams;
  const paging = pagination(params.page, await database.collection('service_locations').countDocuments({}), 12);
  const [customers, locations] = await Promise.all([
    database.collection('customers').find({ active: true }, { projection: { _id: 0, id: 1, name: 1, phone: 1 }, sort: { name: 1, id: 1 } }).toArray(),
    database.collection('service_locations').find({}, { projection: { _id: 0, id: 1, customerId: 1, customerName: 1, name: 1, address: 1, contactName: 1, contactPhone: 1, accessNotes: 1, active: 1, revision: 1, createdAt: 1, updatedAt: 1 }, sort: { customerName: 1, name: 1, id: 1 }, skip: paging.offset, limit: paging.pageSize }).toArray()
  ]);
  const rows: ServiceLocationRow[] = locations.map(row => ({
    id: String(row.id), customerId: String(row.customerId), customerName: String(row.customerName), name: String(row.name), address: String(row.address),
    contactName: String(row.contactName || ''), contactPhone: String(row.contactPhone || ''), accessNotes: String(row.accessNotes || ''), active: Boolean(row.active),
    revision: Number(row.revision || 1), createdAt: iso(row.createdAt), updatedAt: iso(row.updatedAt)
  }));
  const customerRows = customers.map(row => ({ id: String(row.id), name: String(row.name), phone: String(row.phone || '') }));
  return <div className="dashboard-shell"><section className={`dashboard-main ${styles.workspace}`}><div className="page-back"><Link href="/dashboard/service"><ChevronLeft size={15}/> Aquarium service</Link></div><header className="dashboard-top"><h1>Customer locations</h1><span className="user-chip">{user.name}</span></header><ServiceSectionTabs active="locations"/><div className="module-intro"><div><p className="eyebrow">SERVICE CUSTOMERS</p><h2>Manage aquarium sites</h2><p>Locations belong to the shared customer directory and keep an append-only change history.</p></div></div><ServiceLocationWorkspace key={paging.page} initialLocations={rows} customers={customerRows}/><ListPagination pathname="/dashboard/service/locations" params={params} paging={paging} label="Saved sites" /></section></div>;
}
