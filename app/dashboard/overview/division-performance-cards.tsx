'use client';

import { useId, useState } from 'react';
import Link from 'next/link';
import { displayedDivisionFinance } from '@/modules/dashboard/finance-display';
import type { DivisionPerformance } from '@/modules/dashboard/division-performance';
import type { OverviewRange } from '@/modules/dashboard/types';

export function DivisionPerformanceCards({ totals, range, division, currency }: {
  totals: DivisionPerformance; range: OverviewRange; division: string; currency: string;
}) {
  const [selected, setSelected] = useState<'income' | 'expenses' | null>(null);
  const sectionId = useId();
  const amount = (value: string) => currency + ' ' + Number(value).toLocaleString('en-LK', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const dates = new URLSearchParams({ from: range.from, to: range.to });
  const expenseQuery = new URLSearchParams({ division, from: range.from, to: range.to });
  const divisionName = ({ 'aquarium-shop': 'Shop', 'fish-farm': 'Farm', 'aquarium-service': 'Service' } as Record<string,string>)[division] || 'Division';
  const costs = [
    ['Stock and materials used', totals.directCosts], ['Staff salaries and employer contributions', totals.salary],
    ['Manual operating expenses', totals.manualExpenses], ['Drawer expenses', totals.drawerExpenses],
    ...(division === 'aquarium-service' ? [['Diesel', totals.diesel]] : []), ['Other posted costs', totals.otherCosts]
  ];
  const revenue = [
    ['Posted sales / invoices', totals.grossSales], ['Less returns and credits', totals.salesReturns], ['Other posted income', totals.otherIncome]
  ];
  const incomeHref = division === 'fish-farm' ? '/dashboard/farm?' + dates + '#farm-sales'
    : (division === 'aquarium-shop' ? '/dashboard/sales?' : '/dashboard/service/invoices?') + dates;
  const displayed = displayedDivisionFinance(totals);
  const metrics = ([['income', 'Income', totals.income], ['expenses', 'Expenses', displayed.expenses]] as const);
  return <section aria-label={divisionName + ' finances'}>
    <div className="bw-overview-kpis">
      {metrics.map(([key, title, value]) => <button type="button" className="bw-overview-kpi bw-finance-drill"
        key={key} aria-expanded={selected === key} aria-controls={sectionId}
        onClick={() => setSelected(current => current === key ? null : key)}>
        <span>{title}</span><b>{amount(value)}</b><small>{selected === key ? 'Hide details' : 'View details'}</small>
      </button>)}
      <div className="bw-overview-kpi"><span>{displayed.isLoss ? 'Loss' : 'Profit'}{displayed.dashboardBasis ? ' (dashboard)' : ''}</span><b>{amount(displayed.result)}</b><small>Income minus shown expenses</small></div>
    </div>
    <section id={sectionId} className="form-panel" hidden={!selected} aria-label={divisionName + ' ' + (selected || 'finance details')}>
      {selected === 'income' && <>
        <h3>{divisionName} income</h3>
        <div className="bw-overview-finance-strip">{revenue.map(([label, value]) => <span key={label}>{label} <b>{amount(value)}</b></span>)}</div>
        {division === 'fish-farm' && <p>Only posted Farm income is counted. Fish production and transfers are not income.</p>}
        <p><Link className="outline-button" href={incomeHref}>View {divisionName} sales</Link></p>
      </>}
      {selected === 'expenses' && <>
        <h3>{divisionName} expenses</h3>
        {totals.dashboardExpenses !== undefined && <p>Dashboard expenses include stock received at cost, less transfers out. Stock already sold or used is not counted again in this figure.</p>}
        <h4>Posted accounting expenses: {amount(totals.expenses)}</h4>
        {displayed.dashboardBasis && <p>Posted accounting {Number(totals.profit) < 0 ? 'loss' : 'profit'}: {amount(totals.profit)}. This uses posted accounting expenses instead of the dashboard stock costs.</p>}
        <div className="bw-overview-finance-strip">{costs.map(([label, value]) => <span key={label}>{label} <b>{amount(value)}</b></span>)}</div>
        {totals.manualCategories.length > 0 && <div className="bw-overview-finance-strip">
          {totals.manualCategories.map(row => <span key={row.id}>{row.label} <b>{amount(row.amount)}</b></span>)}
        </div>}
        {totals.stockCosts ? <section aria-label={divisionName + ' stock costs'}>
          <h4>Stock received: {amount(totals.stockCosts.received)}</h4>
          <div className="bw-overview-finance-strip">
            <span>Purchased stock <b>{amount(totals.stockCosts.purchase)}</b></span>
            <span>Transfers received at cost <b>{amount(totals.stockCosts.incoming)}</b></span>
            <span>Transfers sent at cost <b>{amount(totals.stockCosts.outgoing)}</b></span>
          </div>
          <p>These stock costs are included in the dashboard expense view. The posted accounts are unchanged.</p>
        </section> : totals.stockCosts === null && <p role="status">Stock costs are temporarily unavailable.</p>}
        <p><Link className="outline-button" href={'/dashboard/expenses?' + expenseQuery}>Open expense list</Link>{' '}
          <Link className="outline-button" href={'/dashboard/expenses?' + expenseQuery + '#stock-costs'}>Open stock cost entries</Link>{' '}
          <Link className="outline-button" href={'/dashboard/expenses?' + expenseQuery + '&stockScope=warehouse#stock-costs'}>Main Warehouse stock costs</Link></p>
      </>}
    </section>
  </section>;
}
