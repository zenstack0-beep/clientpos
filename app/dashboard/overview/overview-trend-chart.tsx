'use client';

import { useId, useState } from 'react';
import { Area, AreaChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { ArrowUpRight } from 'lucide-react';
import styles from './overview-trend-chart.module.css';

type TrendRow = { date: string; sales: string; purchases: string };
const series = [
  { key: 'sales', title: 'Shop invoices', description: 'Before returns', color: 'var(--trend-sales)' },
  { key: 'purchases', title: 'Goods received', description: 'Inventory additions', color: 'var(--trend-purchases)' },
] as const;
const dateLabel = new Intl.DateTimeFormat('en-LK', { timeZone: 'Asia/Colombo', dateStyle: 'medium' });
const compactAmount = new Intl.NumberFormat('en-LK', { notation: 'compact', maximumFractionDigits: 1 });
const exactAmount = new Intl.NumberFormat('en-LK', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
function dayText(day: string) { return dateLabel.format(new Date(day + 'T12:00:00+05:30')); }

export function OverviewTrendChart({ rows, currency, onSelect }: { rows: TrendRow[]; currency: string; onSelect: (date: string) => void }) {
  const [visible, setVisible] = useState({ sales: true, purchases: true });
  const [pickedDate, setPickedDate] = useState('');
  const [compact, setCompact] = useState(false);
  const id = useId();
  const gradientId = id.replace(/[^a-zA-Z0-9_-]/g, '');
  if (!rows.length) return <div className="bw-overview-chart-empty">No posted activity for this date range.</div>;
  const chartRows = rows.map(row => ({ ...row, sales: Number(row.sales), purchases: Number(row.purchases) }));
  const selectedDate = rows.some(row => row.date === pickedDate) ? pickedDate : rows[rows.length - 1].date;

  return <div className={styles.chart} role="group" aria-label="Sales and goods received trend">
    <div className={styles.legend} role="group" aria-label="Chart series">
      {series.map(item => <button key={item.key} type="button" className={styles.series} data-series={item.key} aria-pressed={visible[item.key]} onClick={() => setVisible(current => {
        const other = item.key === 'sales' ? 'purchases' : 'sales';
        return current[item.key] && !current[other] ? current : { ...current, [item.key]: !current[item.key] };
      })}>
        <i aria-hidden="true"/><span><strong>{item.title}</strong><small>{item.description}</small></span>
      </button>)}
      <small className={styles.unit}>{currency}</small>
    </div>
    <div className={styles.plot}>
      <ResponsiveContainer width="100%" height="100%" minWidth={0} onResize={width => setCompact(width < 420)}>
        <AreaChart data={chartRows} margin={{ top: 10, right: compact ? 8 : 18, bottom: 4, left: 0 }} onClick={event => {
          const selected = String(event?.activeLabel || '');
          if (rows.some(row => row.date === selected)) onSelect(selected);
        }}>
          <defs>{series.map(item => <linearGradient id={gradientId + item.key} key={item.key} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor={item.color} stopOpacity={0.24}/><stop offset="100%" stopColor={item.color} stopOpacity={0.02}/>
          </linearGradient>)}</defs>
          <CartesianGrid stroke="var(--erp-line)" strokeDasharray="3 4" vertical={false}/>
          <XAxis dataKey="date" tickFormatter={value => String(value).slice(5).replace('-', '/')} tick={{ fill: 'var(--erp-muted)', fontSize: 11 }} tickLine={false} axisLine={false} minTickGap={compact ? 25 : 30} height={28}/>
          <YAxis tickFormatter={value => compactAmount.format(Number(value))} tick={{ fill: 'var(--erp-muted)', fontSize: 11 }} tickLine={false} axisLine={false} tickCount={5} width={compact ? 44 : 55}/>
          <Tooltip
            cursor={{ stroke: 'var(--erp-muted)', strokeDasharray: '4 4' }}
            contentStyle={{ background: 'var(--erp-panel)', border: '1px solid var(--erp-line)', borderRadius: 12, boxShadow: '0 10px 24px rgb(16 42 67 / 0.12)', color: 'var(--erp-ink)' }}
            labelStyle={{ color: 'var(--erp-ink)', fontWeight: 700, marginBottom: 4 }}
            labelFormatter={value => dayText(String(value))}
            formatter={(value, name) => [currency + ' ' + exactAmount.format(Number(value || 0)), series.find(item => item.key === name)?.title || String(name)]}
            isAnimationActive={false}
          />
          {series.filter(item => visible[item.key]).map(item => <Area key={item.key} type="monotone" dataKey={item.key} name={item.key} stroke={item.color} fill={'url(#' + gradientId + item.key + ')'} strokeDasharray={item.key === 'purchases' ? '6 3' : undefined} strokeWidth={2.5} dot={rows.length === 1} activeDot={{ r: 5, stroke: 'var(--erp-panel)', strokeWidth: 2 }} isAnimationActive={false}/>)}
        </AreaChart>
      </ResponsiveContainer>
    </div>
    <div className={styles.actions}>
      <label htmlFor={id + '-day'}>Sales date <select id={id + '-day'} value={selectedDate} onChange={event => setPickedDate(event.target.value)}>{rows.map(row => <option key={row.date} value={row.date}>{dayText(row.date)}</option>)}</select></label>
      <button type="button" onClick={() => onSelect(selectedDate)}>Open sales <ArrowUpRight size={16} aria-hidden="true"/></button>
    </div>
  </div>;
}
