import Link from 'next/link';
import { ChevronLeft } from 'lucide-react';
import { requireUser } from '@/lib/auth/current-user';
import { hasPermission } from '@/lib/auth/permissions';
import { decimal } from '@/lib/financial/decimal';
import { historyProjection, historySort, hydrateSalesHistory, salesHistorySelection, type SalesHistoryDivision, type SalesHistoryParams } from '@/modules/shop/sales-history';
import { pagination } from '@/lib/pagination';
import { ListPagination } from '../list-pagination';
import styles from './sales-history.module.css';

export type { SalesHistoryParams };

export async function ScopedSalesHistory({ searchParams, divisionId }: { searchParams: Promise<SalesHistoryParams>; divisionId: SalesHistoryDivision }) {
  const service = divisionId === 'aquarium-service';
  const listPath = service ? '/dashboard/service/invoices' : '/dashboard/sales';
  const { user, database } = await requireUser();
  const selection = salesHistorySelection(user, divisionId, await searchParams);
  if (!selection) return <section className="offline-page"><h1>Access denied</h1><p>Your role cannot view sales.</p><Link href="/dashboard">Back to overview</Link></section>;
  const { filter, params, invalidRange } = selection;
  const records = database.collection('sales');
  const paging = pagination(params.page, await records.countDocuments(filter));
  const [sales, amounts] = await Promise.all([
    records.find(filter, { projection: historyProjection, sort: historySort, skip: paging.offset, limit: paging.pageSize }).toArray(),
    records.aggregate<{ total: { toString(): string } }>([
      { $match: filter }, { $match: { status: { $ne: 'void' }, void: { $ne: true } } }, { $group: { _id: null, total: { $sum: '$totalAmount' } } }
    ]).next()
  ]);
  const rows = await hydrateSalesHistory(database, user, sales);
  const query = new URLSearchParams();
  for (const key of ['q', 'from', 'to', 'locationId', 'productId'] as const) if (params[key]) query.set(key, params[key]);
  const exportUrl = '/api/sales/history-export?' + new URLSearchParams([...query, ['scope', service ? 'service' : 'shop']]).toString();
  if (paging.page > 1) query.set('page', String(paging.page));
  const queryString = query.toString();
  const returnTo = listPath + (queryString ? '?' + queryString : '');
  return <div className="dashboard-shell"><section className="dashboard-main">
    <div className="page-back"><Link href={service ? '/dashboard/service' : '/dashboard'}><ChevronLeft size={15}/> {service ? 'Service dashboard' : 'Overview'}</Link></div>
    <header className="dashboard-top"><h1>{service ? 'Service invoices' : 'Sales & Returns'}</h1><div className={styles.actions}><a className="outline-button" href={exportUrl}>Export CSV</a><span className="user-chip">{user.name}</span></div></header>
    <form className={styles.filters} method="get" action={listPath}>
      <label className={styles.search}>Search<input name="q" placeholder="Invoice, customer, product or IMEI" defaultValue={params.q} maxLength={100}/></label>
      <label>From<input type="date" name="from" defaultValue={params.from}/></label>
      <label>To<input type="date" name="to" defaultValue={params.to}/></label>
      {params.locationId && <input type="hidden" name="locationId" value={params.locationId}/>}
      {params.productId && <input type="hidden" name="productId" value={params.productId}/>}
      <button type="submit" className="outline-button">Filter</button>
      <Link href={listPath} className="text-button">Clear</Link>
    </form>
    {invalidRange && <p className="form-error" role="alert">Enter both dates, in order, within a 366-day range.</p>}
    <p className={styles.summary}>{paging.total} {paging.total === 1 ? 'invoice' : 'invoices'} · Total LKR {decimal(amounts?.total.toString() || '0').toFixed(2)}{params.productId ? ' · Selected product' : ''}</p>
    <div className="table-wrap"><table><thead><tr><th scope="col">Invoice</th><th scope="col">Date</th><th scope="col">Customer</th><th scope="col">Cashier</th><th scope="col" className={styles.num}>Total</th><th scope="col" className={styles.num}>Paid</th><th scope="col">Status</th><th scope="col">Action</th></tr></thead>
      <tbody>{rows.map(row => {
        const url = '/dashboard/sales/' + encodeURIComponent(row.id) + '?' + new URLSearchParams({ returnTo }).toString();
        return <tr key={row.id}><td><Link className="table-link" href={url}><b>{row.invoiceNumber}</b></Link>{row.serviceJobNumber && <small className={styles.notes}>Aquarium Service · {row.serviceJobNumber}</small>}</td>
          <td className={styles.nowrap}>{row.date}</td><td>{row.customerName}</td><td>{row.cashier}</td><td className={styles.num}>LKR {row.total}</td><td className={styles.num}>LKR {row.paid}</td>
          <td><span className={styles.badge}>{row.status}{row.returned && ' · returns'}</span>{row.status === 'Balance due' && <small className={styles.notes}>LKR {row.balance} remaining</small>}{row.unverified && <small className={styles.notes}>Payment verification pending</small>}</td>
          <td className={styles.num}><Link className="outline-button" href={url} aria-label={`View invoice ${row.invoiceNumber}`}>View</Link></td></tr>;
      })}</tbody></table>{rows.length === 0 && <p className="table-empty">No sales have been posted in this filter.</p>}</div>
    <ListPagination pathname={listPath} params={params} paging={paging} label={service ? 'Service invoices' : 'Shop sales history'}/>
    {!service && hasPermission(user.role, 'sales.create') && <p className="sales-footer"><Link href="/dashboard/pos">Create a sale</Link></p>}
  </section></div>;
}
