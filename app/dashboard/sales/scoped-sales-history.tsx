import Link from 'next/link';
import { ChevronLeft, ReceiptText } from 'lucide-react';
import { requireUser } from '@/lib/auth/current-user';
import { hasPermission } from '@/lib/auth/permissions';
import { decimal } from '@/lib/financial/decimal';
import Decimal from 'decimal.js';
import { parseOverviewRange } from '@/modules/dashboard/date-range';
import { overviewDivisionScope } from '@/modules/dashboard/overview';

import { pagination } from '@/lib/pagination';
import { ListPagination } from '../list-pagination';

export type SalesHistoryParams = { from?: string; to?: string; divisionId?: string; locationId?: string; productId?: string; page?: string };

export async function ScopedSalesHistory({ searchParams, divisionId }: { searchParams: Promise<SalesHistoryParams>; divisionId: 'aquarium-shop' | 'aquarium-service' }) {
  const service = divisionId === 'aquarium-service';
  const listPath = service ? '/dashboard/service/invoices' : '/dashboard/sales';
  const { user, database } = await requireUser();
  const canReadAll = hasPermission(user.role, 'sales.read.all');
  const canReadFinancials = hasPermission(user.role, 'accounting.read');
  const canCreateSale = hasPermission(user.role, 'sales.create');
  if (!overviewDivisionScope(user.role).includes(divisionId) || (!canReadAll && !canReadFinancials && !hasPermission(user.role, 'sales.read.own'))) return <section className="offline-page"><h1>Access denied</h1><p>Your role cannot view sales.</p><Link href="/dashboard">Back to overview</Link></section>;
  const { from, to, locationId, productId, page } = await searchParams;
  const params = { from, to, locationId, productId, page };
  const range = params.from || params.to ? parseOverviewRange(params.from || null, params.to || null) : null;
  const filter: Record<string, unknown> = { divisionId: { $in: [divisionId] } };
  if (!canReadAll && !canReadFinancials) filter.createdByUserId = user.id;
  if (range) filter.occurredAt = { $gte: range.start, $lt: range.endExclusive };
  if (params.locationId && (user.role === 'owner' || user.role === 'manager')) filter.locationId = params.locationId;
  if (params.productId && /^[a-zA-Z0-9_-]{1,100}$/.test(params.productId)) filter['items.productId'] = params.productId;
  const saleRecords = database.collection('sales');
  const paging = pagination(params.page, await saleRecords.countDocuments(filter));
  const sales = await saleRecords.find(filter, { projection: { _id: 0, id: 1, invoiceNumber: 1, customerName: 1, totalAmount: 1, paidAmount: 1, dueAmount: 1, divisionId: 1, occurredAt: 1, serviceJobNumber: 1 }, sort: { createdAt: -1, _id: -1 }, skip: paging.offset, limit: paging.pageSize }).toArray();
  const allocations = sales.length ? await database.collection<{ saleId: string; amount: { toString(): string } }>('payment_allocations').find({ saleId: { $in: sales.map(row => String(row.id)) } }, { projection: { _id: 0, saleId: 1, amount: 1 } }).toArray() : [];
  const allocatedBySale = new Map<string, string>();
  for (const allocation of allocations) allocatedBySale.set(allocation.saleId, decimal(allocatedBySale.get(allocation.saleId) || '0').plus(allocation.amount.toString()).toFixed(2));
  return <div className="dashboard-shell"><section className="dashboard-main"><div className="page-back"><Link href={service ? "/dashboard/service" : "/dashboard"}><ChevronLeft size={15}/> {service ? "Service dashboard" : "Overview"}</Link></div><header className="dashboard-top"><div><h1>{service ? "Service invoices" : "Shop sales history"}</h1>{range && <small>Filtered: {range.range.from} to {range.range.to}{params.productId ? ' · selected product' : ''}</small>}</div><span className="user-chip">{user.name}</span></header><div className="module-intro"><div className="module-icon"><ReceiptText size={20}/></div><div><p className="eyebrow">{service ? "POSTED SERVICE INVOICES" : "POSTED SHOP SALES"}</p><h2>{service ? "Service billing" : "Sales and returns"}</h2><p>Sales remain immutable after posting. Corrections use a separate auditable return record.</p></div></div><div className="table-wrap"><table><thead><tr><th>Invoice</th><th>Customer</th><th>Date</th><th>Total</th><th>Paid at sale</th><th>Balance</th></tr></thead><tbody>{sales.map(row => <tr key={String(row.id)}><td><Link className="table-link" href={`/dashboard/sales/${String(row.id)}`}><b>{String(row.invoiceNumber)}</b></Link>{row.serviceJobNumber && <div><small>Aquarium Service · {String(row.serviceJobNumber)}</small></div>}</td><td>{String(row.customerName)}</td><td>{row.occurredAt ? new Date(String(row.occurredAt)).toLocaleDateString('en-LK') : ''}</td><td>LKR {String(row.totalAmount)}</td><td>LKR {String(row.paidAmount)}</td><td>LKR {Decimal.max(0, decimal(String(row.dueAmount)).minus(allocatedBySale.get(String(row.id)) || '0')).toFixed(2)}</td></tr>)}</tbody></table>{sales.length === 0 && <p className="table-empty">No sales have been posted in this filter.</p>}</div><ListPagination pathname={listPath} params={params} paging={paging} label={service ? "Service invoices" : "Shop sales history"}/>{!service && canCreateSale && <p className="sales-footer"><Link href="/dashboard/pos">Create a sale</Link></p>}</section></div>;
}
