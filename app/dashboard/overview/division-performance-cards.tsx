import Link from 'next/link';
import type { DivisionPerformance } from '@/modules/dashboard/division-performance';
import type { OverviewRange } from '@/modules/dashboard/types';
import { DashboardMetricCards } from './dashboard-metric-cards';

export function DivisionPerformanceCards({ totals, range, division, currency }: {
  totals: DivisionPerformance; range: OverviewRange; division: string; currency: string;
}) {
  const amount = (value: string) => currency + ' ' + Number(value).toLocaleString('en-LK', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const dates = new URLSearchParams({ from: range.from, to: range.to });
  const expenseQuery = new URLSearchParams({ division, from: range.from, to: range.to });
  const costs = [
    ['Stock and materials used', totals.directCosts], ['Staff salaries and employer contributions', totals.salary],
    ['Manual operating expenses', totals.manualExpenses], ['Drawer expenses', totals.drawerExpenses],
    ...(division === 'aquarium-service' ? [['Diesel', totals.diesel]] : []), ['Other posted costs', totals.otherCosts]
  ];
  const revenue = [
    ['Posted sales / invoices', totals.grossSales], ['Less returns and credits', totals.salesReturns], ['Other posted income', totals.otherIncome]
  ];
  return <section aria-label="Income, expenses and profit">
    <DashboardMetricCards metrics={[
      { label: 'Income', value: amount(totals.income), hint: 'After returns and credits' },
      { label: 'Expenses', value: amount(totals.expenses), hint: 'Includes payroll: ' + amount(totals.salary) + (totals.stockCosts ? ' · Stock received at cost (separate): ' + amount(totals.stockCosts.received) : '') },
      { label: Number(totals.profit) < 0 ? 'Loss' : 'Profit', value: amount(totals.profit), hint: 'Income minus expenses for these dates' }
    ]}/>
    {division === 'fish-farm' && Number(totals.grossSales) === 0 && <p className="bw-overview-disclosure">No Farm sales income was posted for these dates.</p>}
    <details className="bw-overview-disclosure">
      <summary>Income and expense breakdown</summary>
      <div className="bw-overview-finance-strip">{revenue.map(([label, value]) => <span key={label}>{label} <b>{amount(value)}</b></span>)}</div>
      <div className="bw-overview-finance-strip">{costs.map(([label, value]) => <span key={label}>{label} <b>{amount(value)}</b></span>)}</div>
      {totals.manualCategories.length > 0 && <><small>Manual expense categories · included above</small><div className="bw-overview-finance-strip">
        {totals.manualCategories.map(category => <span key={category.id}>{category.label} <b>{amount(category.amount)}</b></span>)}
      </div></>}
      {totals.stockCosts ? <><small>Stock costs · separate from the Expenses and Profit totals</small>
        <div className="bw-overview-finance-strip">
          <span>Purchased stock received <b>{amount(totals.stockCosts.purchase)}</b></span>
          <span>Transfers received at cost <b>{amount(totals.stockCosts.incoming)}</b></span>
          <span>Transfers sent at cost <b>{amount(totals.stockCosts.outgoing)}</b></span>
        </div></> : totals.stockCosts === null && <p role="status">Stock costs are temporarily unavailable.</p>}
      <p>Goods bought for stock and internal transfers are not expenses again. Stock is counted at cost when sold or consumed.</p>
      {division === 'fish-farm' && <p>Fish production and transfers are not Farm income. Only posted Farm income is counted here.</p>}
      <p><Link className="outline-button" href={'/dashboard/expenses?' + expenseQuery}>View expenses</Link>{' '}
        <Link className="outline-button" href={'/dashboard/expenses?' + expenseQuery + '#stock-costs'}>View stock cost entries</Link>{' '}
        <Link className="outline-button" href={'/dashboard/staff?' + expenseQuery + '#salary-history'}>View payroll</Link>{' '}
        {division === 'fish-farm' ? <Link className="outline-button" href={'/dashboard/farm?' + dates + '#farm-sales'}>View Farm sales</Link> : <Link className="outline-button" href={(division === 'aquarium-shop' ? '/dashboard/sales?' : '/dashboard/service/invoices?') + dates}>View invoices</Link>}</p>
    </details>
  </section>;
}
