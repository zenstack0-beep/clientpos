export type DashboardMetric = { label: string; value: number | string; hint?: string };

export function DashboardMetricCards({ metrics, label }: { metrics: DashboardMetric[]; label?: string }) {
  return <div className="bw-overview-kpis" aria-label={label}>
    {metrics.map(({ label, value, hint }) => <div key={label} className="bw-overview-kpi">
      <span>{label}</span><b>{typeof value === 'number' ? value.toLocaleString('en-LK') : value}</b>
      {hint && <small>{hint}</small>}
    </div>)}
  </div>;
}
