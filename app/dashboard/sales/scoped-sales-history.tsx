import recordTable from '../responsive-record-table.module.css';
import Link from 'next/link';
import { ChevronLeft } from 'lucide-react';
import { requireUser } from '@/lib/auth/current-user';
import { hasPermission } from '@/lib/auth/permissions';
import { decimal } from '@/lib/financial/decimal';
import { historyProjection, shopHistoryProjection, historySort, hydrateSalesHistory, salesHistorySelection, type SalesHistoryDivision, type SalesHistoryParams } from '@/modules/shop/sales-history';
import { pagination } from '@/lib/pagination';
import { ListPagination } from '../list-pagination';
import styles from './sales-history.module.css';
import { PendingShopInvoices } from './pending-shop-invoices';

export type { SalesHistoryParams };

function SoldItems({ items }: { items: Array<{ name: string; quantity: string | null }> }) {
  const preview = items.slice(0, 2), remaining = items.slice(2);
  const renderItem = (item: (typeof items)[number], index: number) => <li key={index} className={styles.soldItem}>
    <span>{item.name}</span><span className={styles.soldQuantity}>{item.quantity === null ? 'Qty —' : 'Qty ' + item.quantity}</span>
  </li>;
  return <div className={styles.soldItems}>
    <small className={styles.soldLabel}>Sold items</small>
    {items.length
      ? <><ul role="list" className={styles.soldList}>{preview.map(renderItem)}</ul>
          {remaining.length > 0 && <details className={styles.soldDetails}>
            <summary><span className={styles.soldExpand}>Show {remaining.length} more {remaining.length === 1 ? 'item' : 'items'}</span><span className={styles.soldCollapse}>Show fewer items</span></summary>
            <ul role="list" className={styles.soldList}>{remaining.map(renderItem)}</ul>
          </details>}</>
      : <small>Item details unavailable</small>}
  </div>;
}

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
    records.find(filter, { projection: service ? historyProjection : shopHistoryProjection, sort: historySort, skip: paging.offset, limit: paging.pageSize }).toArray(),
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
    <form className={`${styles.filters} bw-ui-filters`} method="get" action={listPath}>
      <label className={styles.search}>Search<input name="q" placeholder="Invoice, customer, product or IMEI" defaultValue={params.q} maxLength={100}/></label>
      <label>From<input type="date" name="from" defaultValue={params.from}/></label>
      <label>To<input type="date" name="to" defaultValue={params.to}/></label>
      {params.locationId && <input type="hidden" name="locationId" value={params.locationId}/>}
      {params.productId && <input type="hidden" name="productId" value={params.productId}/>}
      <button type="submit" className="outline-button">Filter</button>
      <Link href={listPath} className="outline-button">Clear</Link>
    </form>
    {invalidRange && <p className="form-error" role="alert">Enter both dates, in order, within a 366-day range.</p>}
    {!service && <PendingShopInvoices userId={user.id}/>}
    <p className={styles.summary}>{paging.total} {paging.total === 1 ? 'invoice' : 'invoices'} · Total LKR {decimal(amounts?.total.toString() || '0').toFixed(2)}{params.productId ? ' · Selected product' : ''}{!params.from && !params.to ? ' · All dates' : ''}</p>
    <div className={`table-wrap ${recordTable.adaptive}`}><table role="table"><thead role="rowgroup"><tr role="row"><th role="columnheader" scope="col">Invoice</th><th role="columnheader" scope="col">Date</th><th role="columnheader" scope="col">Customer</th><th role="columnheader" scope="col">Cashier</th><th role="columnheader" scope="col" className={styles.num}>Total</th><th role="columnheader" scope="col" className={styles.num}>Paid</th><th role="columnheader" scope="col">Status</th><th role="columnheader" scope="col">Action</th></tr></thead>
      <tbody role="rowgroup">{rows.map(row => {
        const url = '/dashboard/sales/' + encodeURIComponent(row.id) + '?' + new URLSearchParams({ returnTo }).toString();
        return <tr role="row" key={row.id}><td role="cell" data-card-main data-label="Invoice"><Link className="table-link" href={url}><b>{row.invoiceNumber}</b></Link>{row.serviceJobNumber && <small className={styles.notes}>Aquarium Service · {row.serviceJobNumber}</small>}{!service && <SoldItems items={row.soldItems}/>}</td>
          <td role="cell" data-label="Date" className={styles.nowrap}>{row.date}</td><td role="cell" data-label="Customer">{row.customerName}</td><td role="cell" data-label="Cashier">{row.cashier}</td><td role="cell" data-label="Total" className={styles.num}>LKR {row.total}</td><td role="cell" data-label="Paid" className={styles.num}>LKR {row.paid}</td>
          <td role="cell" data-label="Status"><span className={styles.badge}>{row.status}{row.returned && ' · returns'}</span>{row.status === 'Balance due' && <small className={styles.notes}>LKR {row.balance} remaining</small>}{row.unverified && <small className={styles.notes}>Payment verification pending</small>}</td>
          <td role="cell" data-card-actions className={styles.num}><Link className="outline-button" href={url} aria-label={`View invoice ${row.invoiceNumber}`}>View</Link></td></tr>;
      })}</tbody></table>{rows.length === 0 && <p className="table-empty">No sales have been posted in this filter.</p>}</div>
    <ListPagination pathname={listPath} params={params} paging={paging} label={service ? 'Service invoices' : 'Shop sales history'}/>
    {!service && hasPermission(user.role, 'sales.create') && <p className="sales-footer"><Link href="/dashboard/pos">Create a sale</Link></p>}
  </section></div>;
}
