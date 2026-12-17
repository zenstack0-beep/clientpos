import { DivisionPerformanceCards } from './division-performance-cards';
import { overviewPresetRange, overviewPresets } from '@/modules/dashboard/date-range';
import Link from 'next/link';
import type { Db } from 'mongodb';
import type { FarmCreditSummary } from '@/modules/farm/receivables';
import { DashboardMetricCards, type DashboardMetric } from './dashboard-metric-cards';
import { defaultBusinessSettings, readBusinessSettings } from '@/lib/settings/business-settings';
import { loadOverviewSummary, type OverviewUser } from '@/modules/dashboard/overview';

type Module = 'fish-farm' | 'aquarium-service';

export async function ModuleDashboard({ database, user, divisionId, from = null, to = null, farmCredit }: {
  database: Db; user: OverviewUser; divisionId: Module; from?: string | null; to?: string | null; farmCredit?: FarmCreditSummary | null;
}) {
  const isFarm = divisionId === 'fish-farm';
  const heading = isFarm ? 'Fish Farm dashboard' : 'Aquarium Service dashboard';
  const summary = await loadOverviewSummary(database, user, { from, to, divisionId, locationId: null }).catch(error => {
    if (error instanceof Error && error.message === 'OVERVIEW_DIVISION_FORBIDDEN') return null;
    return false as const;
  });
  if (summary === false) return <section className="bw-overview-widget" aria-label={heading}><h2>{heading}</h2><p>Dashboard totals are temporarily unavailable. You can still use the tools below.</p></section>;
  if (!summary) return null;

  const { farm, service } = summary.operations;
  const path = isFarm ? '/dashboard/farm' : '/dashboard/service';
  const performance = summary.financial?.divisionPerformance;
  const finance = summary.financial?.serviceFinance;
  const metrics: DashboardMetric[] = [];
  if (isFarm && farm) {
    metrics.push(
      { label: 'Active tanks and ponds', value: farm.activeTanks, hint: 'Current' },
      { label: 'Fish in active tanks and ponds', value: farm.liveFish, hint: 'Current' },
      { label: 'New batches', value: farm.batches, hint: 'In selected period' },
      { label: 'Fish produced', value: farm.produced, hint: 'In selected period' },
      { label: 'Fish lost', value: farm.mortalityQuantity, hint: 'In selected period' }
    );
  }
  const business = performance || (!isFarm && finance) ? await database.collection<{ _id: string; settings?: unknown }>('business_config').findOne({ _id: 'main' }, { projection: { _id: 0, settings: 1 } }) : null;
  const { currencySymbol } = business?.settings ? readBusinessSettings(business.settings) : defaultBusinessSettings;
  const displayMoney = (value: string) => `${currencySymbol} ${Number(value).toLocaleString('en-LK', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  if (isFarm && farmCredit) {
    metrics.push(
      { label: 'Farm credit sales', value: displayMoney(farmCredit.periodSales), hint: `${farmCredit.periodCount} credit invoices in selected period` },
      { label: 'Farm payments still due', value: displayMoney(farmCredit.outstanding), hint: `${farmCredit.openCount} open credit invoices across all dates` }
    );
  }
  if (!isFarm && service) {
    if (finance) {
      const money = (value: string) => `${currencySymbol} ${Number(value).toLocaleString('en-LK', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
      metrics.push(
        { label: 'Service income', value: money(finance.netInvoiced), hint: 'Invoiced, net of returns' },
        { label: 'Recorded payments', value: money(finance.netPayments), hint: 'Against those invoices, net of refunds' },
        { label: 'Outstanding balance', value: money(finance.outstanding), hint: 'Against those invoices' }
      );
    }
    metrics.push(
      { label: 'Open jobs', value: service.openJobs, hint: 'Current' },
      { label: 'Upcoming jobs', value: service.upcomingJobs, hint: 'Current' },
      { label: 'Overdue jobs', value: service.overdueJobs, hint: 'Current' }
    );
  }
  if (!metrics.length && !performance) return null;
  return <section className="bw-overview-widget" aria-label={heading}>
    <header className="bw-overview-widget-head"><h2>{heading}</h2><small>{summary.range.from} to {summary.range.to}</small></header>
    <div className="bw-finance-period">
      <div className="bw-finance-presets" aria-label="Reporting periods">{overviewPresets.filter(([id]) => ['today', 'this-week', 'this-month', 'this-year'].includes(id)).map(([id, label]) => {
        if (id === 'custom') return null;
        const range = overviewPresetRange(id, new Date(summary.generatedAt));
        return <Link key={id} className="outline-button" href={path + '?' + new URLSearchParams(range)} aria-current={range.from === summary.range.from && range.to === summary.range.to ? 'true' : undefined}>{label}</Link>;
      })}</div>
      <form className="bw-overview-date-inputs bw-finance-custom" action={path} aria-label="Custom financial date range">
        <label>From<input name="from" type="date" defaultValue={summary.range.from} required/></label>
        <label>To<input name="to" type="date" defaultValue={summary.range.to} required/></label>
        <button className="outline-button" type="submit">Apply range</button>
      </form>
    </div>
    {performance ? <DivisionPerformanceCards totals={performance} range={summary.range} division={divisionId} currency={currencySymbol}/> : summary.financial?.divisionPerformance === null ? <p className="bw-overview-disclosure">Income and expenses are temporarily unavailable.</p> : null}
    <DashboardMetricCards metrics={metrics}/>
    {isFarm && farmCredit === null && <p className="bw-overview-disclosure">Farm credit balances are temporarily unavailable.</p>}
    {isFarm && farmCredit && <p><Link className="outline-button" href={path + '?' + new URLSearchParams({ ...summary.range, farmSales: 'credit' }) + '#farm-sale-filters'}>View credit sales for this period</Link></p>}
    {!isFarm && finance && <p><Link className="outline-button" href={`/dashboard/service/invoices?from=${encodeURIComponent(summary.range.from)}&to=${encodeURIComponent(summary.range.to)}`}>View service invoices</Link></p>}
  </section>;
}
