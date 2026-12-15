import { FinancialVoidAction } from '../../financial-void-action';
import Link from 'next/link';
import { ChevronLeft, Fuel } from 'lucide-react';
import { requireUser } from '@/lib/auth/current-user';
import type { PageQuery } from '@/lib/pagination';
import { businessDateToday } from '@/lib/timezone';
import { serviceFuelFiltersSchema } from '@/lib/validation/service-fuel';
import { canReadServiceFuel, canRecordServiceFuel, readServiceFuelExpenses } from '@/modules/service/fuel-expenses';
import { ListPagination } from '../../list-pagination';
import { ServiceSectionTabs } from '../service-section-tabs';
import { FuelExpenseForm } from './fuel-expense-form';
import styles from './fuel-expenses.module.css';

export const dynamic = 'force-dynamic';
const href = '/dashboard/service/fuel';

export default async function ServiceFuelPage({ searchParams }: { searchParams: Promise<PageQuery> }) {
  const { user, database } = await requireUser();
  if (!canReadServiceFuel(user.role)) {
    return <section className="offline-page"><h1>Access denied</h1><p>Your role cannot view Service diesel expenses.</p><Link href="/dashboard">Back to overview</Link></section>;
  }

  const params = await searchParams;
  const parsed = serviceFuelFiltersSchema.safeParse({ from: params.from, to: params.to, vehicle: params.vehicle });
  const result = parsed.success ? await readServiceFuelExpenses(database, user.role, parsed.data, params.page) : null;
  const today = businessDateToday();
  const field = (name: string) => typeof params[name] === 'string' ? params[name] : undefined;
  return <div className="dashboard-shell"><section className="dashboard-main">
    <div className="page-back"><Link href="/dashboard/service"><ChevronLeft size={15}/> Aquarium service</Link></div>
    <header className="dashboard-top"><h1>Service diesel expenses</h1><span className="user-chip">{user.name}</span></header>
    <ServiceSectionTabs active="fuel"/>
    <div className="module-intro"><div className="module-icon"><Fuel size={20} aria-hidden="true"/></div><div>
      <p className="eyebrow">AQUARIUM SERVICE</p><h2>Vehicle diesel log</h2>
      <p>See how much was recorded for Service vehicles by date or registration.</p>
    </div></div>
    {canRecordServiceFuel(user.role) && <FuelExpenseForm today={today}/>}
    <section className="form-panel" aria-label="Diesel expense history">
      <h2>Recorded expenses</h2>
      <form className={`${styles.filters} bw-ui-filters`} method="get" action={href}>
        <label>From<input type="date" name="from" defaultValue={field('from')}/></label>
        <label>To<input type="date" name="to" defaultValue={field('to')}/></label>
        <label>Vehicle<input name="vehicle" defaultValue={field('vehicle')} maxLength={32} placeholder="Exact registration or name"/></label>
        <div className={styles.actions}><button className="outline-button" type="submit">Apply filters</button>
          {(params.from || params.to || params.vehicle) && <Link href={href} className="outline-button">Clear</Link>}
        </div>
      </form>
      {!result ? <p className="form-error" role="alert">Enter valid filters. The start date must be on or before the end date.</p> : <>
        <div className="bw-overview-kpis" aria-label="Diesel expense totals">
          <div className="bw-overview-kpi"><span>Active expenses in view</span><b>{result.activeCount.toLocaleString('en-LK')}</b></div>
          <div className="bw-overview-kpi"><span>Total recorded diesel spend</span><b>LKR {result.total}</b></div>
        </div>
        {result.rows.length ? <div className={`${styles.tableWrap} bw-ui-table`}><table className={styles.table}>
          <caption className={styles.srOnly}>Recorded Aquarium Service diesel expenses</caption>
          <thead><tr><th scope="col">Date</th><th scope="col">Vehicle</th><th scope="col">Amount</th><th scope="col">Litres</th>
            <th scope="col">Reference / notes</th><th scope="col">Recorded by</th><th scope="col">Status / action</th></tr></thead>
          <tbody>{result.rows.map(row => <tr key={row.id}>
            <td>{row.refuelDate}</td><td>{row.vehicle}</td><td>LKR {row.amount}</td><td>{row.litres ?? '—'}</td>
            <td>{row.reference || '—'}{row.notes && <small>{row.notes}</small>}</td><td>{row.recordedBy}</td>
            <td>{row.voided ? <><b>Voided</b><small>{row.voided.reason} · {row.voided.byName} · {row.voided.at.slice(0, 10)}</small></> : (canRecordServiceFuel(user.role) ? <FinancialVoidAction kind="diesel" id={row.id}/> : 'Recorded')}</td>
          </tr>)}</tbody>
        </table></div> : <p className={styles.muted}>No diesel expenses match these filters.</p>}
        <ListPagination pathname={href} params={parsed.success ? parsed.data : {}} paging={result.paging} label="Diesel expenses"/>
      </>}
    </section>
  </section></div>;
}
