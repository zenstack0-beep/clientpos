import Link from 'next/link';
import { pagination, type PageQuery } from '@/lib/pagination';
import type { readStockCosts } from '@/modules/expenses/stock-costs';
import { ListPagination } from '../list-pagination';
import styles from './expenses.module.css';

type StockCosts = Awaited<ReturnType<typeof readStockCosts>>;
export function StockCostPanel({ stock, scope, warehouse, params }: { stock: StockCosts | null; scope: string; warehouse: boolean; params: PageQuery }) {
  const link = new URLSearchParams();
  for (const key of ['division','from','to','category'] as const) {
    if (typeof params[key] === 'string') link.set(key, params[key]);
  }
  if (!warehouse) link.set('stockScope','warehouse');
  const back = '/dashboard/expenses' + (link.size ? '?' + link : '') + '#stock-costs';
  const labels = { purchase: 'Purchase stock received', incoming: 'Transfer in at cost', outgoing: 'Transfer out at cost' };
  return <section className="form-panel" id="stock-costs">
    <h2>{scope} stock costs</h2>
    <p className={styles.muted}>Purchase costs include discount and freight. Transfers use stock cost without markup. These amounts are not additional cash expenses or sales. Supplier returns are listed separately on their receipts.</p>
    <Link href={back} className="outline-button">{warehouse ? 'Show selected division' : 'Show Main Warehouse'}</Link>
    {!stock ? <p role="status">Stock costs are temporarily unavailable.</p> : <>
      <div className="bw-overview-kpis">{(Object.keys(labels) as (keyof typeof labels)[]).map(key =>
        <div className="bw-overview-kpi" key={key}><span>{labels[key]}</span><b>LKR {stock.totals[key]}</b></div>)}</div>
      {stock.rows.length ? <div className={`${styles.tableWrap} bw-ui-table`}><table className={styles.table}>
        <thead><tr><th scope="col">Date</th><th scope="col">Reference</th><th scope="col">Type</th><th scope="col">Item</th><th scope="col">From / to</th><th scope="col">Quantity</th><th scope="col">Cost</th></tr></thead>
        <tbody>{stock.rows.map(row => <tr key={row.key}>
          <td>{new Date(row.date).toLocaleDateString('en-LK',{ timeZone:'Asia/Colombo' })}</td>
          <td>{row.purchaseId ? <Link href={`/dashboard/purchases/${row.purchaseId}`}>{row.reference}</Link> : row.reference}</td>
          <td>{labels[row.kind]}</td><td>{row.product}</td><td>{row.from} → {row.to}</td><td>{row.quantity} {row.unit}</td><td>LKR {row.amount}</td>
        </tr>)}</tbody>
      </table></div> : <p>No stock cost records match these dates.</p>}
      <ListPagination pathname="/dashboard/expenses" params={params} paging={pagination(params.stockPage, stock.count)} pageKey="stockPage" anchor="stock-costs" label="Stock costs"/>
    </>}
  </section>;
}
