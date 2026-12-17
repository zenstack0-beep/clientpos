'use client';

import { displayedDivisionFinance } from '@/modules/dashboard/finance-display';
import { DivisionPerformanceCards } from './division-performance-cards';
import Link from 'next/link';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { Activity, ArrowDownRight, ArrowRight, Boxes, CalendarDays, CheckCircle2, ChevronDown, Clock3, Download, Expand, Fish, PackageCheck, RefreshCw, Settings2, ShoppingCart, UsersRound, Wallet, Wrench, X } from 'lucide-react';
import { hasPermission } from '@/lib/auth/permissions';
import { encryptPayload } from '@/lib/offline/crypto';
import { getLocalDatabase, prepareUserSync } from '@/lib/offline/database';
import type { OverviewFactsOffline, OverviewRange, OverviewSummary } from '@/modules/dashboard/types';

import { OverviewTrendChart } from './overview-trend-chart';

import { overviewPresetRange, overviewPresets, parseOverviewRange, type OverviewPreset } from '@/modules/dashboard/date-range';

const quickPeriods: readonly OverviewPreset[] = ['today', 'last-2-days', 'last-7-days', 'this-week', 'this-month', 'last-month', 'custom'];
type WidgetId = 'finance' | 'divisions' | 'inventory' | 'farm' | 'service' | 'analytics' | 'products' | 'activity' | 'actions';

const widgetLabels: Record<WidgetId, string> = {
  finance: 'Financial snapshot', divisions: 'Division operations', inventory: 'Inventory intelligence', farm: 'Fish farm',
  service: 'Service workload', analytics: 'Sales and purchasing trend', products: 'Top products', activity: 'Recent activity', actions: 'Action centre'
};
const allWidgets: WidgetId[] = ['finance', 'divisions', 'inventory', 'farm', 'service', 'analytics', 'products', 'activity', 'actions'];

function textMoney(value: string | null | undefined, currency = 'LKR') {
  return `${currency} ${Number(value || 0).toLocaleString('en-LK', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}
function textNumber(value: number | null | undefined) {
  return value === null || value === undefined ? '—' : value.toLocaleString('en-LK');
}
function percentage(current: string | number, previous: string | number) {
  const now = Number(current), before = Number(previous);
  if (!Number.isFinite(now) || !Number.isFinite(before) || before === 0) return null;
  return ((now - before) / Math.abs(before)) * 100;
}
function percentLabel(value: number | null) {
  if (value === null) return 'No prior baseline';
  return `${value > 0 ? '+' : ''}${value.toFixed(1)}% vs previous period`;
}
function buildQuery(range: OverviewRange, divisionId: string, locationId: string) {
  const query = new URLSearchParams({ from: range.from, to: range.to });
  if (divisionId) query.set('divisionId', divisionId);
  if (locationId) query.set('locationId', locationId);
  return query.toString();
}
function drillUrl(path: string, range: OverviewRange, divisionId: string, locationId: string, extra?: Record<string, string>) {
  const query = new URLSearchParams(buildQuery(range, divisionId, locationId));
  for (const [key, value] of Object.entries(extra || {})) if (value) query.set(key, value);
  return `${path}?${query.toString()}`;
}
function csvCell(value: string | number) { return `"${String(value).replaceAll('"', '""')}"`; }

function offlineTarget(href: string) {
  const path = href.split('?')[0];
  if (path.startsWith('/dashboard/sales/')) return '/dashboard/sales';
  if (path.startsWith('/dashboard/purchases/')) return '/dashboard/purchases';
  return path;
}

function Drill({ href, offline, onOfflineNavigate, className = '', children, title }: { href: string; offline: boolean; onOfflineNavigate?: (href: string) => void; className?: string; title?: string; children: ReactNode }) {
  if (offline) return <button type="button" className={className} title={title} onClick={() => onOfflineNavigate?.(offlineTarget(href))}>{children}</button>;
  return <Link href={href} className={className} title={title}>{children}</Link>;
}

export function OverviewDashboard({
  initialSummary, userId, role, currency = 'LKR', offline = false, offlineFacts, onOfflineNavigate
}: {
  initialSummary: OverviewSummary | null;
  userId: string;
  role: string;
  currency?: string;
  offline?: boolean;
  offlineFacts?: OverviewFactsOffline;
  onOfflineNavigate?: (href: string) => void;
}) {
  const [summary, setSummary] = useState<OverviewSummary | null>(initialSummary);
  const [range, setRange] = useState<OverviewRange>(() => initialSummary?.range || overviewPresetRange('today'));
  const initialPreset: OverviewPreset = offline ? 'custom' : 'today';
  const [preset, setPreset] = useState<OverviewPreset>(initialPreset);
  const [appliedPreset, setAppliedPreset] = useState<OverviewPreset>(initialPreset);
  const [showCustom, setShowCustom] = useState(false);
  const requestId = useRef(0);
  const applying = useRef(false);
  const [rangeError, setRangeError] = useState('');
  const [divisionId, setDivisionId] = useState(initialSummary?.filters.divisionId || '');
  const [locationId, setLocationId] = useState(initialSummary?.filters.locationId || '');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [customize, setCustomize] = useState(false);
  const [hiddenWidgets, setHiddenWidgets] = useState<WidgetId[]>([]);
  const [fullScreen, setFullScreen] = useState<WidgetId | null>(null);
  const [online, setOnline] = useState(true);
  const appliedRange = summary?.range || range;
  const appliedDivisionId = summary?.filters.divisionId || '';
  const appliedLocationId = summary?.filters.locationId || '';
  const shopWorkspace = !offline && initialSummary?.filters.divisionId === 'aquarium-shop';

  const saveOfflineSnapshot = useCallback(async (value: OverviewSummary) => {
    if (offline) return;
    try {
      await prepareUserSync(userId, role);
      const encrypted = await encryptPayload({ role, summary: value });
      await getLocalDatabase().metadata.put({ key: `dashboard-overview:${userId}`, value: encrypted, updatedAt: Date.now() });
    } catch { /* dashboard remains usable if browser storage is unavailable */ }
  }, [offline, role, userId]);

  const loadSummary = useCallback(async (nextRange: OverviewRange, nextDivision: string, nextLocation: string, selection?: OverviewPreset) => {
    if (offline || !navigator.onLine || (!selection && applying.current)) return;
    if (!parseOverviewRange(nextRange.from, nextRange.to)) {
      if (selection) setRangeError('Choose a valid start and end date, up to 366 days.');
      return;
    }
    const id = ++requestId.current;
    if (selection) { applying.current = true; setRangeError(''); }
    setLoading(true); setError('');
    try {
      const response = await fetch(`/api/dashboard/overview?${buildQuery(nextRange, shopWorkspace ? 'aquarium-shop' : nextDivision, nextLocation)}`, { cache: 'no-store', headers: { Accept: 'application/json' } });
      const payload = await response.json() as OverviewSummary | { error?: string };
      if (id !== requestId.current) return;
      if (!response.ok || !('financial' in payload)) throw new Error('error' in payload ? payload.error : 'Dashboard update failed.');
      const next = payload as OverviewSummary;
      setSummary(next);
      if (selection) {
        setAppliedPreset(selection); setPreset(selection); setRange(next.range);
        setDivisionId(next.filters.divisionId); setLocationId(next.filters.locationId); setShowCustom(false);
      }
      await saveOfflineSnapshot(next);
    } catch (cause) {
      if (id === requestId.current) setError(cause instanceof Error ? cause.message : 'Dashboard update failed.');
    } finally {
      if (id === requestId.current) { applying.current = false; setLoading(false); }
    }
  }, [offline, saveOfflineSnapshot, shopWorkspace]);

  useEffect(() => {
    if (initialSummary) void saveOfflineSnapshot(initialSummary);
  }, [initialSummary, saveOfflineSnapshot]);
  useEffect(() => {
    const frame = window.requestAnimationFrame(() => {
      try {
        const raw = localStorage.getItem(`dashboard-widgets:${userId}`);
        if (raw) setHiddenWidgets(JSON.parse(raw) as WidgetId[]);
      } catch { /* keep default widgets */ }
    });
    return () => window.cancelAnimationFrame(frame);
  }, [userId]);
  useEffect(() => {
    const update = () => setOnline(navigator.onLine);
    update(); window.addEventListener('online', update); window.addEventListener('offline', update);
    return () => { window.removeEventListener('online', update); window.removeEventListener('offline', update); };
  }, []);
  useEffect(() => {
    if (offline) return;
    const refreshAfterSync = () => { if (navigator.onLine) void loadSummary(appliedRange, appliedDivisionId, appliedLocationId); };
    const visible = () => { if (document.visibilityState === 'visible' && navigator.onLine) void loadSummary(appliedRange, appliedDivisionId, appliedLocationId); };
    window.addEventListener('bw-local-data-updated', refreshAfterSync);
    document.addEventListener('visibilitychange', visible);
    const timer = window.setInterval(() => { if (document.visibilityState === 'visible' && navigator.onLine) void loadSummary(appliedRange, appliedDivisionId, appliedLocationId); }, 60_000);
    return () => { window.removeEventListener('bw-local-data-updated', refreshAfterSync); document.removeEventListener('visibilitychange', visible); window.clearInterval(timer); };
  }, [appliedDivisionId, appliedLocationId, appliedRange, loadSummary, offline]);

  const visibleWidgets = useMemo(() => allWidgets.filter(id => !hiddenWidgets.includes(id)), [hiddenWidgets]);
  const roleAllows = (id: WidgetId) => id === 'finance' || id === 'analytics' || id === 'products' ? Boolean(summary?.permissions.financial) : id === 'inventory' ? Boolean(summary?.permissions.inventory) : id === 'farm' ? Boolean(summary?.permissions.farm) : id === 'service' ? Boolean(summary?.permissions.service) : true;
  const filteredDivisions = summary?.divisions.filter(item => !appliedDivisionId || item.id === appliedDivisionId) || [];
  const saleHref = drillUrl('/dashboard/sales', appliedRange, appliedDivisionId, appliedLocationId);
  const purchaseHref = drillUrl('/dashboard/purchases', appliedRange, appliedDivisionId, appliedLocationId);
  const goodsHref = appliedDivisionId && (!appliedLocationId || appliedLocationId === appliedDivisionId || appliedLocationId === 'main-warehouse')
    ? '/dashboard/expenses?' + new URLSearchParams({ division: appliedDivisionId, ...appliedRange,
      ...(appliedLocationId === 'main-warehouse' ? {stockScope: 'warehouse'} : {}) }) + '#stock-costs' : purchaseHref;
  const inventoryLocation = shopWorkspace ? summary?.locations.find(item => item.id === 'aquarium-shop')?.id || '' : appliedLocationId;
  const inventoryHref = (status: string) => drillUrl('/dashboard/inventory', appliedRange, appliedDivisionId, inventoryLocation, { status });
  const farmHref = drillUrl('/dashboard/farm', appliedRange, appliedDivisionId, appliedLocationId);
  const serviceHref = (status: string) => drillUrl('/dashboard/service', appliedRange, appliedDivisionId, appliedLocationId, { status });
  const farmActivityHref = (activity: string, anchor: string) => drillUrl('/dashboard/farm', appliedRange, appliedDivisionId, appliedLocationId, { activity }) + '#' + anchor;

  function applyPreset(next: OverviewPreset) {
    setShowCustom(false);
    setPreset(next);
    setRangeError('');
    if (next !== 'custom') setRange(overviewPresetRange(next));
  }
  function setDivision(value: string) {
    setDivisionId(value); setLocationId('');
  }
  function toggleWidget(id: WidgetId) {
    setHiddenWidgets(current => {
      const next = current.includes(id) ? current.filter(item => item !== id) : [...current, id];
      try { localStorage.setItem(`dashboard-widgets:${userId}`, JSON.stringify(next)); } catch { /* keep current device state */ }
      return next;
    });
  }
  function exportSummary() {
    if (!summary) return;
    const rows: Array<[string, string | number]> = [['Report', 'Blue Water business overview'], ['Period', `${summary.range.from} to ${summary.range.to}`], ['Division', summary.filters.divisionId || 'All permitted divisions']];
    if (summary.financial) rows.push(
      ['Sales and service invoices before returns', summary.financial.shopSalesIncluded ? summary.financial.salesAmount : 'Not included for this filter'],
      ['Sales invoices', summary.financial.shopSalesIncluded ? summary.financial.salesCount : 'Not included for this filter'],
      ['Invoice discounts', summary.financial.shopSalesIncluded ? summary.financial.salesDiscounts : 'Not included for this filter'],
      ['Average invoice value', summary.financial.shopSalesIncluded ? summary.financial.averageInvoice : 'Not included for this filter'],
      ['Goods received', summary.financial.purchaseAmount], ['Purchase receipts', summary.financial.purchaseCount],
      ...(!shopWorkspace ? [
        ['Customer receivables (current)', summary.financial.customerReceivables], ['Customer advances (current)', summary.financial.customerAdvances],
        ['Supplier payables (current)', summary.financial.supplierPayables], ['Supplier advances (current)', summary.financial.supplierAdvances]
      ] as Array<[string, string]> : []),
      ...(summary.financial.inventoryValue === null ? [] : [['Inventory value (current)', summary.financial.inventoryValue] as [string, string]])
    );
    const divisionPerformance = summary.financial?.divisionPerformance;
    if (divisionPerformance) {
      const view = displayedDivisionFinance(divisionPerformance);
      rows.push(['Income (net)', divisionPerformance.income], [view.dashboardBasis ? 'Dashboard expenses' : 'Expenses', view.expenses],
        [view.dashboardBasis ? 'Dashboard profit / loss' : 'Profit / loss', view.result]);
      if (view.dashboardBasis) rows.push(['Posted accounting expenses', divisionPerformance.expenses], ['Posted accounting profit / loss', divisionPerformance.profit]);
    }
    if (summary.financial?.serviceFinance) {
      const service = summary.financial.serviceFinance;
      rows.push(['Aquarium Service income (net invoiced)', service.netInvoiced], ['Recorded payments net of refunds against those invoices', service.netPayments], ['Outstanding against those invoices', service.outstanding]);
    }
    if (!shopWorkspace) rows.push(['Products', summary.operations.productCount ?? 'Not available'], ['Customers', summary.operations.customerCount ?? 'Not available'], ['Suppliers', summary.operations.supplierCount ?? 'Not available']);
    rows.push(['Low stock products', summary.operations.lowStockCount ?? 'Not available'], ['Out of stock products', summary.operations.outOfStockCount ?? 'Not available'], ['Open cash sessions', summary.operations.openCashSessions ?? 'Not available']);
    if (summary.operations.farm) rows.push(['Active tanks / ponds', summary.operations.farm.activeTanks], ['Live fish', summary.operations.farm.liveFish], ['Production batches in period', summary.operations.farm.batches], ['Fish produced in period', summary.operations.farm.produced], ['Mortality events in period', summary.operations.farm.mortalities], ['Mortality count in period', summary.operations.farm.mortalityQuantity]);
    if (summary.operations.service) rows.push(['Open service jobs', summary.operations.service.openJobs], ['Overdue service jobs', summary.operations.service.overdueJobs], ['Upcoming service jobs', summary.operations.service.upcomingJobs]);
    for (const trend of summary.trends) rows.push([`Sales and service invoices ${trend.date}`, trend.sales], [`Goods received ${trend.date}`, trend.purchases]);
    for (const product of summary.topProducts) rows.push([`Top product: ${product.name} · quantity`, product.quantity], [`Top product: ${product.name} · sales`, product.sales]);
    for (const item of summary.activity) rows.push([`Activity: ${item.reference} · ${item.occurredAt}`, item.amount ?? item.summary]);
    const file = new Blob([rows.map(row => row.map(csvCell).join(',')).join('\r\n')], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(file), link = document.createElement('a');
    link.href = url; link.download = `blue-water-overview-${summary.range.from}-to-${summary.range.to}.csv`; link.click(); URL.revokeObjectURL(url);
  }
  function requestSync() { window.dispatchEvent(new Event('bw-sync-now')); }
  function openFromChart(day: string) {
    if (!day) return;
    const dayRange = { from: day, to: day };
    if (offline) onOfflineNavigate?.('/dashboard/sales');
    else window.location.assign(drillUrl('/dashboard/sales', dayRange, appliedDivisionId, appliedLocationId));
  }

  const operationalCounts = summary?.operations;
  const availableAlerts = [
    ...(operationalCounts?.outOfStockCount ? [{ id: 'out', title: 'Products out of stock', detail: `${textNumber(operationalCounts.outOfStockCount)} tracked products have no available units.`, href: inventoryHref('out') }] : []),
    ...(operationalCounts?.lowStockCount ? [{ id: 'low', title: 'Low stock needs review', detail: `${textNumber(operationalCounts.lowStockCount)} tracked products are at or below their minimum.`, href: inventoryHref('low') }] : []),
    ...(operationalCounts?.service?.overdueJobs ? [{ id: 'service', title: 'Overdue service work', detail: `${textNumber(operationalCounts.service.overdueJobs)} scheduled jobs are past due.`, href: drillUrl('/dashboard/service', appliedRange, appliedDivisionId, appliedLocationId, { status: 'overdue' }) }] : [])
  ];

  function widget(id: WidgetId, content: ReactNode, span = 'span-6') {
    if (!roleAllows(id) || !visibleWidgets.includes(id)) return null;
    const isFull = fullScreen === id;
    return <section className={`bw-overview-widget bw-overview-widget--${id} ${span}${isFull ? ' is-fullscreen' : ''}`} key={id} aria-label={widgetLabels[id]}>
      {isFull && <button type="button" className="bw-overview-scrim" aria-label="Close expanded widget" onClick={() => setFullScreen(null)}/>}
      <header className="bw-overview-widget-head"><h2>{widgetLabels[id]}</h2><button type="button" className="bw-overview-icon-button" aria-label={isFull ? 'Close full screen' : `Expand ${widgetLabels[id]}`} onClick={() => setFullScreen(isFull ? null : id)}>{isFull ? <X size={15}/> : <Expand size={15}/>}</button></header>
      <div className="bw-overview-widget-body">{content}</div>
    </section>;
  }

  const financial = summary?.financial;
  const moneyText = (value: string | null | undefined) => textMoney(value, currency);
  const defaultLowStockLabel = operationalCounts?.lowStockCount === 0 ? 'Stock thresholds are in range' : 'Check replenishment needs';
  const lastUpdated = summary ? new Date(summary.generatedAt).toLocaleString('en-LK', { timeZone: 'Asia/Colombo', dateStyle: 'medium', timeStyle: 'short' }) : 'No cloud snapshot saved';

  const reportingPeriod = <div className="bw-finance-period">
            <div><strong>Reporting period</strong><span aria-live="polite">{appliedRange.from} to {appliedRange.to}{offline || !online ? ' · last saved view' : ''}</span></div>
            <div className="bw-finance-presets" role="group" aria-label={shopWorkspace ? "Shop sales date ranges" : "Financial snapshot date ranges"}>
              {overviewPresets.filter(([key]) => (shopWorkspace ? ['today', 'this-week', 'this-month', 'this-year', 'custom'] : quickPeriods).includes(key)).map(([key, label]) => <button type="button" key={key} className="outline-button" disabled={offline || !online || loading} aria-expanded={key === 'custom' ? showCustom : undefined} aria-pressed={key === 'custom' ? showCustom || appliedPreset === 'custom' : appliedPreset === key && !showCustom} onClick={() => {
                setRangeError('');
                if (key === 'custom') {
                  if (!showCustom) { setRange(appliedRange); setPreset('custom'); }
                  setShowCustom(value => !value);
                  return;
                }
                setShowCustom(false);
                void loadSummary(overviewPresetRange(key), divisionId, locationId, key);
              }}>{key === 'custom' ? (shopWorkspace ? 'Date Range' : 'Custom range') : label}</button>)}
            </div>
            {showCustom && <form className="bw-overview-date-inputs bw-finance-custom" aria-label="Custom financial date range" onSubmit={event => {
              event.preventDefault();
              void loadSummary(range, divisionId, locationId, 'custom');
            }}>
              <label>From<input type="date" required value={range.from} max={range.to || undefined} disabled={offline || !online || loading} onChange={event => setRange(current => ({ ...current, from: event.target.value }))}/></label>
              <label>To<input type="date" required value={range.to} min={range.from || undefined} disabled={offline || !online || loading} onChange={event => setRange(current => ({ ...current, to: event.target.value }))}/></label>
              <button className="outline-button" type="submit" disabled={offline || !online || loading}>Apply range</button>
            </form>}
          </div>;

  return <section className="bw-overview" aria-label={shopWorkspace ? "Shop dashboard" : "Business overview"}>
    <header className="bw-overview-heading">
      <div><p className="eyebrow">OPERATIONS / OVERVIEW</p><h1>{appliedDivisionId === 'aquarium-shop' ? 'Main shop dashboard' : 'Business overview'}</h1><p>{summary ? `${summary.range.from} to ${summary.range.to}` : 'Sales, stock and scheduled work in one place.'}</p></div>
      <div className="bw-overview-heading-actions">
        {shopWorkspace && hasPermission(role, 'sales.create') && <Drill href="/dashboard/pos" offline={offline} onOfflineNavigate={onOfflineNavigate} className="bw-pos-main-action"><ShoppingCart size={18} aria-hidden="true"/> New Sale</Drill>}
        <span className={`bw-overview-connect-pill${offline ? ' is-offline' : ''}`} role="status">{offline ? 'Offline snapshot' : 'Cloud data'}</span>
        <button type="button" className="outline-button" aria-expanded={customize} aria-controls="overview-widget-settings" onClick={() => { setCustomize(value => !value); setFullScreen(null); }}><Settings2 size={14}/> Customize</button>
        <button type="button" className="outline-button" disabled={!summary || offline} onClick={exportSummary}><Download size={14}/> Export</button>
        <button type="button" className="outline-button" disabled={loading || offline || !online} onClick={() => void loadSummary(appliedRange, appliedDivisionId, appliedLocationId)}><RefreshCw size={14} className={loading ? 'is-spinning' : ''}/> {loading ? 'Refreshing' : 'Refresh'}</button>
      </div>
    </header>

    {shopWorkspace && <section className="bw-overview-controls bw-shop-period" aria-label="Main Shop filters">{reportingPeriod}</section>}
    {shopWorkspace && (financial?.divisionPerformance ? <DivisionPerformanceCards totals={financial.divisionPerformance} range={appliedRange} division={appliedDivisionId} currency={currency}/> : financial?.divisionPerformance === null ? <p className="bw-overview-disclosure">Income and expenses are temporarily unavailable.</p> : null)}

    {customize && <section className="bw-overview-customize" id="overview-widget-settings" aria-label="Customize dashboard widgets"><div><b>Dashboard widgets</b><small>Saved on this device for this user.</small></div><div className="bw-overview-widget-options">{allWidgets.filter(roleAllows).map(id => <label key={id}><input type="checkbox" checked={!hiddenWidgets.includes(id)} onChange={() => toggleWidget(id)}/>{widgetLabels[id]}</label>)}</div><button type="button" className="text-button" onClick={() => { setHiddenWidgets([]); try { localStorage.removeItem(`dashboard-widgets:${userId}`); } catch { /* ignore */ } }}>Restore default</button></section>}

    {!shopWorkspace && <form className="bw-overview-controls" aria-label="Dashboard filters" onSubmit={event => { event.preventDefault(); void loadSummary(range, divisionId, locationId, preset); }}>
      <label><CalendarDays size={14}/><span>Period</span><select value={preset} disabled={offline || loading} onChange={event => applyPreset(event.target.value as OverviewPreset)}>{overviewPresets.map(([key, label]) => <option key={key} value={key}>{label}</option>)}</select></label>
      {preset === 'custom' && !showCustom && <div className="bw-overview-date-inputs"><label>From<input type="date" value={range.from} disabled={offline || loading} onChange={event => setRange(current => ({ ...current, from: event.target.value }))}/></label><label>To<input type="date" value={range.to} disabled={offline || loading} onChange={event => setRange(current => ({ ...current, to: event.target.value }))}/></label></div>}
      <label><span>Division</span><select value={divisionId} disabled={offline || loading || !summary?.divisions.length} onChange={event => setDivision(event.target.value)}><option value="">All permitted divisions</option>{summary?.divisions.map(row => <option key={row.id} value={row.id}>{row.name}</option>)}</select></label>
      <label><span>Location</span><select value={locationId} disabled={offline || loading || !summary?.locations.length} onChange={event => setLocationId(event.target.value)}><option value="">All permitted locations</option>{summary?.locations.filter(row => !divisionId || row.divisionIds.includes(divisionId)).map(row => <option key={row.id} value={row.id}>{row.name}</option>)}</select></label>
      <button className="outline-button bw-overview-apply" type="submit" disabled={offline || loading}><ChevronDown size={14}/> Apply filters</button>
      <span className="bw-overview-updated">Updated {lastUpdated}</span>
    </form>}
    {(error || rangeError) && <p className="form-error" role="alert">{rangeError || error}</p>}
    {offline && <section className="bw-overview-offline-note"><Wallet size={16}/><div><b>Showing the last encrypted cloud snapshot</b><span>{offlineFacts?.pendingOperations ? `${offlineFacts.pendingOperations} local transaction${offlineFacts.pendingOperations === 1 ? '' : 's'} queued to sync. ` : 'New offline transactions are not included in cloud totals yet. '}{offlineFacts?.conflictOperations ? `${offlineFacts.conflictOperations} sync item${offlineFacts.conflictOperations === 1 ? '' : 's'} need review. ` : ''}The snapshot is from {offlineFacts?.lastSyncAt ? new Date(offlineFacts.lastSyncAt).toLocaleString('en-LK', { timeZone: 'Asia/Colombo', dateStyle: 'medium', timeStyle: 'short' }) : lastUpdated}.</span></div><button type="button" className="outline-button" onClick={() => onOfflineNavigate?.('/dashboard/sync')}>Synchronization queue</button></section>}

    {!summary && !offline && <div className="bw-overview-loading" aria-busy="true"><i/><i/><i/><i/></div>}
    {offline && !summary && <section className="bw-overview-offline-note"><Activity size={16}/><div><b>No cloud dashboard snapshot is cached</b><span>Showing the authorized operational data saved on this device. Sign in while connected to refresh the business snapshot.</span></div></section>}

    {summary && <div className="bw-overview-grid">
      {widget('finance', <>
        {financial ? <>
          {!shopWorkspace && reportingPeriod}
          <div className="bw-overview-kpis">
            <Drill href={saleHref} offline={offline} onOfflineNavigate={onOfflineNavigate} className="bw-overview-kpi"><span>{appliedDivisionId === 'aquarium-shop' ? 'Shop sales' : 'Sales and service invoices'}</span><b>{financial.shopSalesIncluded ? moneyText(financial.salesAmount) : '—'}</b><small>{financial.shopSalesIncluded ? `${textNumber(financial.salesCount)} posted invoices · before returns` : 'Invoices are outside this division filter'}</small><em>{financial.shopSalesIncluded ? percentLabel(percentage(financial.salesAmount, financial.previous.salesAmount)) : 'Not configured for this division'}</em></Drill>
            {shopWorkspace && financial.shopSalesByType && (['wholesale', 'retail'] as const).map(type => {
              const row = financial.shopSalesByType![type];
              const label = type === 'wholesale' ? 'Wholesale' : 'Retail';
              const href = drillUrl('/dashboard/sales', appliedRange, appliedDivisionId, appliedLocationId, { saleType: type });
              return <Drill key={type} href={href} offline={offline} onOfflineNavigate={onOfflineNavigate} className="bw-overview-kpi"><span>{label} sales</span><b>{moneyText(row.amount)}</b><small>{textNumber(row.count)} posted invoices · before returns</small><em>View {type} transactions <ArrowRight size={12}/></em></Drill>;
            })}
            {shopWorkspace && financial.shopSalesByType && (['wholesale', 'retail'] as const).map(type => {
              const row = financial.shopSalesByType![type];
              const label = type === 'wholesale' ? 'Wholesale' : 'Retail';
              return <Drill key={type + '-average'} href={drillUrl('/dashboard/sales', appliedRange, appliedDivisionId, appliedLocationId, { saleType: type })} offline={offline} onOfflineNavigate={onOfflineNavigate} className="bw-overview-kpi"><span>Average {type} sale</span><b>{row.count ? moneyText(row.average) : '—'}</b><small>Total {type} sales ÷ posted invoices</small><em>{row.count ? 'Posted invoice value per transaction' : 'No invoices in this period'}</em></Drill>;
            })}
            {financial.serviceFinance && <Drill href={drillUrl('/dashboard/service/invoices', appliedRange, 'aquarium-service', appliedLocationId)} offline={offline} onOfflineNavigate={onOfflineNavigate} className="bw-overview-kpi">
              <span>Aquarium Service income</span><b>{moneyText(financial.serviceFinance.netInvoiced)}</b>
              <small>{textNumber(financial.serviceFinance.count)} invoices in range · net of returns</small>
              <em>Recorded payments {moneyText(financial.serviceFinance.netPayments)} · Due {moneyText(financial.serviceFinance.outstanding)}</em>
            </Drill>}
            <Drill href={goodsHref} offline={offline} onOfflineNavigate={onOfflineNavigate} className="bw-overview-kpi"><span>Goods received</span><b>{moneyText(financial.purchaseAmount)}</b><small>{textNumber(financial.purchaseCount)} supplier receipts · inventory additions</small><em>{percentLabel(percentage(financial.purchaseAmount, financial.previous.purchaseAmount))}</em></Drill>
            <Drill href={saleHref} offline={offline} onOfflineNavigate={onOfflineNavigate} className="bw-overview-kpi"><span>Average invoice</span><b>{financial.shopSalesIncluded ? moneyText(financial.averageInvoice) : '—'}</b><small>Posted invoice value per transaction</small><em>{percentLabel(percentage(financial.salesCount ? Number(financial.salesAmount) / financial.salesCount : 0, financial.previous.salesCount ? Number(financial.previous.salesAmount) / financial.previous.salesCount : 0))}</em></Drill>
            <Drill href={saleHref} offline={offline} onOfflineNavigate={onOfflineNavigate} className="bw-overview-kpi"><span>Invoice discounts</span><b>{financial.shopSalesIncluded ? moneyText(financial.salesDiscounts) : '—'}</b><small>Invoice and line discounts recorded</small><em>{textNumber(financial.salesCount)} invoices in current period</em></Drill>
            {!shopWorkspace && <Drill href="/dashboard/customers" offline={offline} onOfflineNavigate={onOfflineNavigate} className="bw-overview-kpi"><span>Customer receivables</span><b>{moneyText(financial.customerReceivables)}</b><small>Current shared customer balance</small><em>Point-in-time · all divisions</em></Drill>}
            {!shopWorkspace && <Drill href="/dashboard/suppliers" offline={offline} onOfflineNavigate={onOfflineNavigate} className="bw-overview-kpi"><span>Supplier payables</span><b>{moneyText(financial.supplierPayables)}</b><small>Current shared supplier balance</small><em>Point-in-time · all divisions</em></Drill>}
          </div>
          {shopWorkspace && financial.shopSalesByType && <p className="bw-overview-subnote">Older invoices without a saved sale type use the customer&apos;s current category. Walk-in sales count as retail.{financial.shopSalesByType.unclassified.count > 0 && <> <Link href={drillUrl('/dashboard/sales', appliedRange, appliedDivisionId, appliedLocationId, { saleType: 'unclassified' })}>{textNumber(financial.shopSalesByType.unclassified.count)} unclassified invoices ({moneyText(financial.shopSalesByType.unclassified.amount)})</Link> are included only in total Shop sales.</>}</p>}
          {financial.inventoryValue !== null && <div className="bw-overview-finance-strip">{!shopWorkspace && <><span>Customer advances <b>{moneyText(financial.customerAdvances)}</b></span><span>Supplier advances <b>{moneyText(financial.supplierAdvances)}</b></span></>}<span>Inventory value <b>{moneyText(financial.inventoryValue)}</b></span></div>}
          <p className="bw-overview-disclosure">{shopWorkspace ? 'Shop invoice totals are before returns.' : 'Combined invoice totals are before returns. Service income is net of returns, and recorded payments and balances are for the service invoices in the selected dates.'} Card and bank amounts are not independently verified. Purchase totals show goods received, not expenses.</p>
        </> : <div className="bw-overview-restricted"><Wallet size={18}/><div><b>Financial totals are restricted for this role</b><span>Open operational information is limited to your assigned business permissions.</span></div></div>}
      </>, 'span-12')}

      {widget('divisions', <div className="bw-overview-division-grid">{filteredDivisions.map(division => {
        const link = division.id === 'aquarium-shop' ? '/dashboard/sales' : division.id === 'fish-farm' ? '/dashboard/farm' : '/dashboard/service';
        const Icon = division.id === 'aquarium-shop' ? ShoppingCart : division.id === 'fish-farm' ? Fish : Wrench;
        const farm = summary.operations.farm, service = summary.operations.service;
        return <Drill key={division.id} href={drillUrl(link, appliedRange, division.id, appliedLocationId)} offline={offline} onOfflineNavigate={onOfflineNavigate} className="bw-overview-division-card">
          <span className="bw-overview-division-icon"><Icon size={16}/></span><b>{division.name}</b>
          {division.id === 'aquarium-shop' && <><strong>{financial ? moneyText(financial.salesByDivision?.[division.id]?.amount || '0.00') : '—'}</strong><small>{financial ? `${textNumber(financial.salesByDivision?.[division.id]?.count || 0)} invoices this period` : 'Sales metrics are role restricted'}</small></>}
          {division.id === 'fish-farm' && (farm ? <><strong>{textNumber(farm.liveFish)} live fish</strong><small>{textNumber(farm.activeTanks)} active tanks · {textNumber(farm.batches)} batches in period · {textNumber(farm.mortalities)} mortality events</small></> : <small>Farm data is not in this role&apos;s scope.</small>)}
          {division.id === 'aquarium-service' && (service ? <><strong>{textNumber(service.openJobs)} open jobs</strong><small>{textNumber(service.overdueJobs)} overdue · {textNumber(service.upcomingJobs)} due in 7 days</small>{financial && <small>{moneyText(financial.salesByDivision?.[division.id]?.amount || '0.00')} invoiced this period</small>}</> : <small>Service data is not in this role&apos;s scope.</small>)}
          <span className="bw-overview-card-link">Open division <ArrowRight size={13}/></span>
        </Drill>;
      })}</div>, 'span-12')}

      {widget('analytics', <>
        <div className="bw-overview-chart-title"><span>Posted invoice value and goods received</span><small>Select a date to open that day’s sales.</small></div>
        <OverviewTrendChart rows={summary.trends} currency={currency} onSelect={openFromChart}/>
      </>, 'span-8')}

      {widget('inventory', <>
        <div className="bw-overview-stat-row">
          <Drill href={inventoryHref('')} offline={offline} onOfflineNavigate={onOfflineNavigate}><span>Tracked products</span><b>{textNumber(summary.operations.trackedProductCount)}</b></Drill>
          <Drill href={inventoryHref('low')} offline={offline} onOfflineNavigate={onOfflineNavigate}><span>Low stock</span><b>{textNumber(summary.operations.lowStockCount)}</b></Drill>
          <Drill href={inventoryHref('out')} offline={offline} onOfflineNavigate={onOfflineNavigate}><span>Out of stock</span><b>{textNumber(summary.operations.outOfStockCount)}</b></Drill>
          {financial?.inventoryValue !== null && financial?.inventoryValue !== undefined && <Drill href={inventoryHref('')} offline={offline} onOfflineNavigate={onOfflineNavigate}><span>Stock valuation</span><b>{moneyText(financial.inventoryValue)}</b></Drill>}
        </div>
        {summary.operations.inventoryValueByLocation.length > 0 && <div className="bw-overview-location-bars">{summary.operations.inventoryValueByLocation.slice(0, 6).map(row => {
          const max = Math.max(...summary.operations.inventoryValueByLocation.map(item => Number(item.value)), 1);
          return <Drill key={row.locationId} href={drillUrl('/dashboard/inventory', appliedRange, appliedDivisionId, row.locationId)} offline={offline} onOfflineNavigate={onOfflineNavigate} className="bw-overview-location-row"><span>{row.name}</span><i><b style={{ width: `${Math.max(3, Number(row.value) / max * 100)}%` }}/></i><strong>{moneyText(row.value)}</strong></Drill>;
        })}</div>}
        <p className="bw-overview-subnote">Available stock deducts reservations and offline allocations. Values are shown only to accounting-authorized roles.</p>
      </>, 'span-6')}

      {widget('farm', summary.operations.farm ? <div className="bw-overview-stat-row bw-overview-stat-row-three">
        <Drill href={farmHref} offline={offline} onOfflineNavigate={onOfflineNavigate}><span>Live fish</span><b>{textNumber(summary.operations.farm.liveFish)}</b></Drill>
        <Drill href={farmHref} offline={offline} onOfflineNavigate={onOfflineNavigate}><span>Active tanks / ponds</span><b>{textNumber(summary.operations.farm.activeTanks)}</b></Drill>
        <Drill href={farmActivityHref('production', 'fish-batches')} offline={offline} onOfflineNavigate={onOfflineNavigate}><span>Production batches</span><b>{textNumber(summary.operations.farm.batches)}</b><small>{textNumber(Number(summary.operations.farm.produced))} fish produced</small></Drill>
        <Drill href={farmActivityHref('mortality', 'farm-events')} offline={offline} onOfflineNavigate={onOfflineNavigate}><span>Mortality events</span><b>{textNumber(summary.operations.farm.mortalities)}</b><small>{textNumber(Number(summary.operations.farm.mortalityQuantity))} fish recorded</small></Drill>
      </div> : <p className="bw-overview-empty">No fish-farm records are available in the selected period or current role scope.</p>, 'span-6')}

      {widget('service', summary.operations.service ? <div className="bw-overview-service-stats">
        <Drill href={serviceHref('open')} offline={offline} onOfflineNavigate={onOfflineNavigate}><Clock3 size={16}/><span><b>{textNumber(summary.operations.service.openJobs)}</b><small>Open jobs</small></span></Drill>
        <Drill href={serviceHref('overdue')} offline={offline} onOfflineNavigate={onOfflineNavigate}><ArrowDownRight size={16}/><span><b>{textNumber(summary.operations.service.overdueJobs)}</b><small>Past scheduled date</small></span></Drill>
        <Drill href={serviceHref('upcoming')} offline={offline} onOfflineNavigate={onOfflineNavigate}><CalendarDays size={16}/><span><b>{textNumber(summary.operations.service.upcomingJobs)}</b><small>Due within 7 days</small></span></Drill>
        <p>Service agreements are tracked as terms only; the system does not currently post recurring invoices or service revenue.</p>
      </div> : <p className="bw-overview-empty">Service workload is available to service-authorized roles.</p>, 'span-6')}

      {widget('products', <>
        {summary.topProducts.length ? <div className="bw-overview-top-products">{summary.topProducts.map((product, index) => <Drill key={product.id} href={drillUrl('/dashboard/sales', appliedRange, appliedDivisionId, appliedLocationId, { productId: product.id })} offline={offline} onOfflineNavigate={onOfflineNavigate} className="bw-overview-product-row"><span>{index + 1}</span><b>{product.name}</b><small>{textNumber(Number(product.quantity))} sold</small><strong>{moneyText(product.sales)}</strong></Drill>)}</div> : <p className="bw-overview-empty">No product sales are recorded for this period.</p>}
        <p className="bw-overview-subnote">Ranks by posted sale line value. Returns and product profitability are not included in this ranking.</p>
      </>, 'span-4')}

      {widget('actions', <>
        {availableAlerts.length ? <div className="bw-overview-alert-list">{availableAlerts.map(alert => <Drill key={alert.id} href={alert.href} offline={offline} onOfflineNavigate={onOfflineNavigate} className="bw-overview-alert"><span className="bw-overview-alert-mark"><Activity size={14}/></span><span><b>{alert.title}</b><small>{alert.detail}</small></span><ArrowRight size={14}/></Drill>)}</div> : <div className="bw-overview-clear-state"><CheckCircle2 size={19}/><span><b>{defaultLowStockLabel}</b><small>No supported priority alerts are present in the current snapshot.</small></span></div>}
        <div className="bw-overview-quick-actions">
          {hasPermission(role, 'sales.create') && <Drill href="/dashboard/pos" offline={offline} onOfflineNavigate={onOfflineNavigate} className="primary-link"><ShoppingCart size={14}/> New sale</Drill>}
          {hasPermission(role, 'purchases.manage') && <Drill href="/dashboard/purchases" offline={offline} onOfflineNavigate={onOfflineNavigate} className="outline-button"><PackageCheck size={14}/> Receive stock</Drill>}
          {hasPermission(role, 'products.manage') && <Drill href="/dashboard/products" offline={offline} onOfflineNavigate={onOfflineNavigate} className="outline-button"><Boxes size={14}/> Add product</Drill>}
          {hasPermission(role, 'customers.manage') && <Drill href="/dashboard/customers" offline={offline} onOfflineNavigate={onOfflineNavigate} className="outline-button"><UsersRound size={14}/> Add customer</Drill>}
          {!shopWorkspace && hasPermission(role, 'farm.manage') && <Drill href="/dashboard/farm" offline={offline} onOfflineNavigate={onOfflineNavigate} className="outline-button"><Fish size={14}/> Farm record</Drill>}
          {!shopWorkspace && hasPermission(role, 'service.manage') && <Drill href="/dashboard/service" offline={offline} onOfflineNavigate={onOfflineNavigate} className="outline-button"><Wrench size={14}/> Service job</Drill>}
          <button type="button" className="outline-button" disabled={offline || !online} onClick={requestSync}><RefreshCw size={14}/> Synchronize now</button>
        </div>
        <div className="bw-overview-live-counts">{!shopWorkspace && <><span>Products <b>{textNumber(summary.operations.productCount)}</b></span><span>Customers <b>{textNumber(summary.operations.customerCount)}</b></span><span>Suppliers <b>{textNumber(summary.operations.supplierCount)}</b></span></>}<span>Open registers <b>{textNumber(summary.operations.openCashSessions)}</b></span></div>
      </>, 'span-12')}

      {widget('activity', <>
        {summary.activity.length ? <div className="bw-overview-activity-list">{summary.activity.map(item => <Drill key={item.id} href={item.href} offline={offline} onOfflineNavigate={onOfflineNavigate} className="bw-overview-activity-row"><span className="bw-overview-activity-icon">{item.kind === 'sale' ? <ShoppingCart size={14}/> : item.kind === 'purchase' ? <PackageCheck size={14}/> : item.kind === 'farm' ? <Fish size={14}/> : <Wrench size={14}/>}</span><span className="bw-overview-activity-main"><b>{item.reference}</b><small>{item.summary} · {item.employee}</small></span><span className="bw-overview-activity-meta"><b>{item.amount === null ? item.kind : moneyText(item.amount)}</b><small>{new Date(item.occurredAt).toLocaleString('en-LK', { timeZone: 'Asia/Colombo', dateStyle: 'medium', timeStyle: 'short' })}</small></span></Drill>)}</div> : <p className="bw-overview-empty">No recorded activity falls in this date range.</p>}
        <div className="bw-overview-list-links">{summary.permissions.financial && <Drill href={saleHref} offline={offline} onOfflineNavigate={onOfflineNavigate}>View sales <ArrowRight size={13}/></Drill>}{summary.permissions.financial && <Drill href={purchaseHref} offline={offline} onOfflineNavigate={onOfflineNavigate}>View purchases <ArrowRight size={13}/></Drill>}</div>
      </>, 'span-12')}
    </div>}

    {offline && offlineFacts && <section className="bw-overview-local-facts"><header><h2>Available on this device</h2><span>Cached and locally recorded operational data</span></header><div className="bw-overview-facts-grid"><article><span>Cached products</span><b>{textNumber(offlineFacts.products)}</b></article><article><span>Cached customers</span><b>{textNumber(offlineFacts.customers)}</b></article><article><span>Queued local transactions</span><b>{textNumber(offlineFacts.pendingOperations)}</b></article><article><span>Sync items to review</span><b>{textNumber(offlineFacts.conflictOperations)}</b></article><article><span>Low stock</span><b>{textNumber(offlineFacts.lowStock)}</b></article><article><span>Out of stock</span><b>{textNumber(offlineFacts.outOfStock)}</b></article>{offlineFacts.stockValue !== null && <article><span>Cached stock value</span><b>{moneyText(offlineFacts.stockValue)}</b></article>}</div></section>}

    <footer className="bw-overview-footer"><span>Cloud-confirmed records are current as of the timestamp above.</span><span>Balances are point-in-time values; period filters apply to transaction and operating activity where supported.</span></footer>
  </section>;
}
