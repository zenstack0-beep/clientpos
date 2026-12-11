'use client';

import { useState } from 'react';
import { Area, AreaChart, CartesianGrid, Legend, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';

type TrendRow = { date: string; sales: string; purchases: string };

export function OverviewTrendChart({ rows, currency, onSelect }: { rows: TrendRow[]; currency: string; onSelect: (date: string) => void }) {
  const [visible, setVisible] = useState({ sales: true, purchases: true });
  if (!rows.length) return <div className="bw-overview-chart-empty">No posted activity for this date range.</div>;
  const chartRows = rows.map(row => ({ ...row, sales: Number(row.sales), purchases: Number(row.purchases) }));
  return <div className="bw-overview-chart" aria-label="Sales and goods received trend">
    <ResponsiveContainer width="100%" height="100%">
      <AreaChart data={chartRows} margin={{ top: 8, right: 12, bottom: 0, left: 0 }} onClick={event => {
        const selectedDate = String((event as { activeLabel?: unknown } | undefined)?.activeLabel || '');
        if (rows.some(row => row.date === selectedDate)) onSelect(selectedDate);
      }}>
        <CartesianGrid stroke="var(--erp-line)" strokeDasharray="3 3" vertical={false}/>
        <XAxis dataKey="date" tickFormatter={value => String(value).slice(5)} tick={{ fill: 'var(--erp-muted)', fontSize: 12 }} tickLine={false} axisLine={false} minTickGap={22}/>
        <YAxis tickFormatter={value => `${currency} ${Number(value).toLocaleString('en-LK')}`} tick={{ fill: 'var(--erp-muted)', fontSize: 12 }} tickLine={false} axisLine={false} width={104}/>
        <Tooltip labelFormatter={value => new Date(`${String(value)}T12:00:00+05:30`).toLocaleDateString('en-LK', { timeZone: 'Asia/Colombo', dateStyle: 'medium' })} formatter={(value, name) => [`${currency} ${Number(value || 0).toLocaleString('en-LK', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`, name === 'sales' ? 'Shop invoices' : 'Goods received']}/>
        <Legend verticalAlign="top" align="right" height={32} onClick={event => {
          const key = String(event.dataKey);
          if (key === 'sales' || key === 'purchases') setVisible(current => ({ ...current, [key]: !current[key] }));
        }} formatter={value => value === 'sales' ? 'Shop invoices' : 'Goods received'}/>
        {visible.sales && <Area type="monotone" dataKey="sales" name="sales" stroke="var(--erp-accent)" fill="var(--erp-accent)" fillOpacity={0.14} strokeWidth={2} activeDot={{ r: 4 }} isAnimationActive={false}/>}
        {visible.purchases && <Area type="monotone" dataKey="purchases" name="purchases" stroke="var(--erp-muted)" fill="var(--erp-muted)" fillOpacity={0.08} strokeWidth={2} activeDot={{ r: 4 }} isAnimationActive={false}/>}
      </AreaChart>
    </ResponsiveContainer>
    <button type="button" className="bw-overview-chart-drill" onClick={() => onSelect(rows.at(-1)?.date || '')}>Open sales for latest day</button>
  </div>;
}