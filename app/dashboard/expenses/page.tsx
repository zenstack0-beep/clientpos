import { FuelExpenseForm } from '../service/fuel/fuel-expense-form';
import { canRecordServiceFuel } from '@/modules/service/fuel-expenses';
import { FinancialVoidAction } from '../financial-void-action';
import Link from 'next/link';
import { ChevronLeft, ExternalLink, Wallet } from 'lucide-react';
import { requireUser } from '@/lib/auth/current-user';
import type { PageQuery } from '@/lib/pagination';
import { businessDateToday } from '@/lib/timezone';
import { expenseDivisionSchema, expenseDivisions, expenseFilterPayloadSchema } from '@/lib/validation/operating-expenses';
import { readDrawerExpenses } from '@/modules/expenses/drawer-expenses';
import { readStockCosts } from '@/modules/expenses/stock-costs';
import { StockCostPanel } from './stock-cost-panel';
import { readLinkedExpenseSources } from '@/modules/expenses/linked-sources';
import { canReadOperatingExpenses, canRecordOperatingExpenses, readManualExpenses } from '@/modules/expenses/operating-expenses';
import { ListPagination } from '../list-pagination';
import { canManageExpenseCategories, readExpenseCategories } from '@/modules/expenses/categories';
import { ExpenseCategoryProvider, ExpenseHistoryCategoryLabel, ExpenseHistoryCategoryOptions } from './expense-category-provider';
import { ExpenseCategoryManager } from './expense-category-manager';
import { ExpenseForm } from './expense-form';
import styles from './expenses.module.css';

export const dynamic = 'force-dynamic';
const href = '/dashboard/expenses';

export default async function ExpensesPage({ searchParams }: { searchParams: Promise<PageQuery> }) {
  const { user, database } = await requireUser();
  if (!canReadOperatingExpenses(user.role)) {
    return <section className="offline-page"><h1>Access denied</h1><p>You do not have access to operating expense records.</p><Link href="/dashboard">Back to overview</Link></section>;
  }

  const params = await searchParams;
  const division = expenseDivisionSchema.safeParse(params.division).data ?? 'aquarium-shop';
  const divisionName = expenseDivisions.find(item => item.id === division)?.label ?? division;
  const options = await readExpenseCategories(database, division);
  const parsed = expenseFilterPayloadSchema.refine(filters => !filters.category || options.categories.some(row => row.id === filters.category))
    .safeParse({ division: params.division, from: params.from, to: params.to, category: params.category });
  const warehouse = params.stockScope === 'warehouse';
  const stockScope = warehouse ? 'main-warehouse' : division;
  const rawStockPage = typeof params.stockPage === 'string' && /^\d+$/.test(params.stockPage) ? Number(params.stockPage) : 1;
  const stockPage = Math.min(10000, Math.max(1, rawStockPage));
  const [manual, sources, drawer, stock] = parsed.success ? await Promise.all([
    readManualExpenses(database, user.role, parsed.data, params.page),
    readLinkedExpenseSources(database, division, { from: parsed.data.from || undefined, to: parsed.data.to || undefined }, user.role).catch(() => null),
    readDrawerExpenses(database, user.role, division, {
      from: parsed.data.from || undefined, to: parsed.data.to || undefined
    }, params.drawerPage).catch(() => null),
    readStockCosts(database, stockScope, { from: parsed.data.from || undefined, to: parsed.data.to || undefined }, stockPage).catch(() => null)
  ]) : [null, [], null, null] as const;
  const field = (name: string) => typeof params[name] === 'string' ? params[name] : '';
  function divisionLink(target: string) {
    const query = new URLSearchParams({ division: target });
    for (const date of ['from', 'to']) if (field(date)) query.set(date, field(date));
    return href + '?' + query.toString();
  }

  return <ExpenseCategoryProvider key={division} initial={options}><div className="dashboard-shell"><section className="dashboard-main">
    <div className="page-back"><Link href="/dashboard"><ChevronLeft size={15}/> Overview</Link></div>
    <header className="dashboard-top"><h1>Expenses</h1><span className="user-chip">{user.name}</span></header>
    <nav className="service-section-tabs" aria-label="Expense divisions">{expenseDivisions.map(item =>
      <Link key={item.id} href={divisionLink(item.id)} aria-current={division === item.id ? 'page' : undefined} className={division === item.id ? 'active' : ''}>{item.label}</Link>
    )}</nav>
    <div className="module-intro"><div className="module-icon"><Wallet size={20} aria-hidden="true"/></div><div>
      <p className="eyebrow">{divisionName}</p><h2>Operating expenses</h2>
      <p>Record bills and costs. Purchases, salary and other linked records stay in their own registers.</p>
    </div></div>

    <section className="form-panel">
      <h2>Filter expenses</h2>
      <form className={`${styles.filters} bw-ui-filters`} method="get" action={href}>
        <input type="hidden" name="division" value={division}/>
        {warehouse && <input type="hidden" name="stockScope" value="warehouse"/>}
        <label>From<input type="date" name="from" defaultValue={field('from')}/></label>
        <label>To<input type="date" name="to" defaultValue={field('to')}/></label>
        <label>Manual category<select key={division} name="category" defaultValue={field('category')}>
          <option value="">All manual categories</option><ExpenseHistoryCategoryOptions/>
        </select></label>
        <div className={styles.actions}><button className="outline-button" type="submit">Apply filters</button>
          <Link href={href + '?division=' + division} className="outline-button">Clear filters</Link></div>
      </form>
      {!parsed.success && <p className="form-error" role="alert">Check the dates and category. The start date must be on or before the end date.</p>}
    </section>

    {parsed.success && sources === null && <section className="form-panel"><h2>Linked registers</h2><p role="status">These totals are temporarily unavailable. Manual expenses are shown separately below.</p></section>}
    {sources && sources.length > 0 && <section className="form-panel">
      <h2>Linked registers</h2>
      <p className={styles.muted}>Read-only totals for the selected dates. These figures stay separate from manually recorded expenses.</p>
      <div className={styles.sourceGrid}>{sources.map(source => <article className={`${styles.sourceCard} bw-ui-card`} key={source.key}>
        <h3>{source.label}</h3>
        {source.amount !== null && <p className={styles.sourceAmount}>LKR {source.amount}</p>}
        {source.count !== null && <p className={styles.muted}>{source.count} {source.count === 1 ? 'record' : 'records'}</p>}
        <p>{source.description}</p>
        {source.excludedFromSubtotal && <small className={styles.muted}>Not included in manual total</small>}
        {source.href && <Link className="outline-button" href={source.href} prefetch={false}>Open {source.label} <ExternalLink size={14} aria-hidden="true"/></Link>}
      </article>)}</div>
    </section>}

    {parsed.success && <StockCostPanel stock={stock} scope={warehouse ? 'Main Warehouse' : divisionName} warehouse={warehouse} params={{ ...params, division }}/>}

    {parsed.success && <section className="form-panel" id="drawer-expense-history">
      <h2>Cash drawer expenses</h2>
      <p className={styles.muted}>Read-only expenses already posted from cash drawers for this division and date range. Do not enter them again in the manual expense form. The manual category filter does not apply here.</p>
      {drawer ? <>
        <div className="bw-overview-kpis" aria-label="Drawer expense totals">
          <div className="bw-overview-kpi"><span>Drawer expenses in view</span><b>{drawer.paging.total.toLocaleString('en-LK')}</b></div>
          <div className="bw-overview-kpi"><span>Drawer expenses total</span><b>LKR {drawer.amount}</b></div>
        </div>
        {drawer.rows.length ? <div className={`${styles.tableWrap} bw-ui-table`}><table className={styles.table}>
          <thead><tr><th scope="col">Date</th><th scope="col">Cash register</th><th scope="col">Amount</th><th scope="col">Reason</th><th scope="col">Recorded by</th></tr></thead>
          <tbody>{drawer.rows.map(row => <tr key={row.id}>
            <td>{row.date}</td><td>{row.register || '—'}</td><td>LKR {row.amount}</td><td>{row.note || '—'}</td><td>{row.recordedBy || '—'}</td>
          </tr>)}</tbody>
        </table></div> : <p className={styles.muted}>No cash drawer expenses match these dates.</p>}
        <ListPagination pathname={href} params={{ ...parsed.data, page: params.page }} paging={drawer.paging} pageKey="drawerPage" anchor="drawer-expense-history" label="Drawer expenses"/>
      </> : <p role="status">Drawer expenses are temporarily unavailable.</p>}
    </section>}

    {division === 'aquarium-service' && canRecordServiceFuel(user.role) && <div id="diesel-expense-entry"><FuelExpenseForm today={businessDateToday()}/></div>}

    {canManageExpenseCategories(user.role) && <ExpenseCategoryManager key={division} division={division} divisionName={divisionName}/>}
    {canRecordOperatingExpenses(user.role) && <ExpenseForm key={division} division={division} today={businessDateToday()}/>}

    {manual && parsed.success && <section className="form-panel" id="manual-expense-history">
      <h2>Manually recorded expenses</h2>
      <div className="bw-overview-kpis" aria-label="Manual expense totals">
        <div className="bw-overview-kpi"><span>Active expenses in view</span><b>{manual.activeCount.toLocaleString('en-LK')}</b></div>
        <div className="bw-overview-kpi"><span>Manual expenses total</span><b>LKR {manual.amount}</b></div>
      </div>
      {manual.rows.length ? <div className={`${styles.tableWrap} bw-ui-table`}><table className={styles.table}>
        <thead><tr><th scope="col">Date</th><th scope="col">Category</th><th scope="col">Amount</th><th scope="col">Reference / notes</th><th scope="col">Recorded by</th><th scope="col">Status / action</th></tr></thead>
        <tbody>{manual.rows.map(row => <tr key={row.id}>
            <td>{row.expenseDate}</td><td><ExpenseHistoryCategoryLabel categoryId={row.categoryId} subcategoryId={row.subcategoryId}/></td>
            <td>LKR {row.amount}</td><td>{row.reference || '—'}{row.notes && <small>{row.notes}</small>}</td><td>{row.recordedBy}</td>
            <td>{row.voided ? <><b>Voided</b><small>{row.voided.reason} · {row.voided.byName} · {row.voided.at.slice(0, 10)}</small></> : (canRecordOperatingExpenses(user.role) ? <FinancialVoidAction kind="expense" id={row.id}/> : 'Recorded')}</td>
          </tr>)}</tbody>
      </table></div> : <p className={styles.muted}>No manual expenses match these filters.</p>}
      <ListPagination pathname={href} params={{ ...parsed.data, drawerPage: params.drawerPage }} paging={manual.paging} anchor="manual-expense-history" label="Manual expenses"/>
    </section>}
  </section></div></ExpenseCategoryProvider>;
}
