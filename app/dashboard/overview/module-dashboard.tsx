import Link from 'next/link';
import type { Db } from 'mongodb';
import { DashboardMetricCards, type DashboardMetric } from './dashboard-metric-cards';
import { defaultBusinessSettings, readBusinessSettings } from '@/lib/settings/business-settings';
import { loadOverviewSummary, type OverviewUser } from '@/modules/dashboard/overview';

type Module = 'fish-farm' | 'aquarium-service';

export async function ModuleDashboard({ database, user, divisionId, from = null, to = null }: {
  database: Db; user: OverviewUser; divisionId: Module; from?: string | null; to?: string | null;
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
  if (!isFarm && service) {
    if (finance) {
      const business = await database.collection<{ _id: string; settings?: unknown }>('business_config').findOne({ _id: 'main' }, { projection: { _id: 0, settings: 1 } });
      const { currencySymbol } = business?.settings ? readBusinessSettings(business.settings) : defaultBusinessSettings;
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
  if (!metrics.length) return null;
  return <section className="bw-overview-widget" aria-label={heading}>
    <header className="bw-overview-widget-head"><h2>{heading}</h2><small>{summary.range.from} to {summary.range.to}</small></header>
    <DashboardMetricCards metrics={metrics}/>
    {!isFarm && finance && <p><Link className="outline-button" href={`/dashboard/service/invoices?from=${encodeURIComponent(summary.range.from)}&to=${encodeURIComponent(summary.range.to)}`}>View service invoices</Link></p>}
  </section>;
}
