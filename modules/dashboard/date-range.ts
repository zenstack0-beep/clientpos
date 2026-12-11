import type { OverviewRange } from './types';

const DAY_MS = 86_400_000;
const COLOMBO_OFFSET = '+05:30';
const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

function shiftDate(value: string, days: number): string {
  const date = new Date(`${value}T00:00:00.000Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

export const overviewPresets = [
  ['today', 'Today'], ['yesterday', 'Yesterday'], ['last-2-days', 'Last 2 days'], ['last-7-days', 'Last 7 days'],
  ['this-week', 'This week'], ['this-month', 'This month'], ['last-month', 'Last month'],
  ['this-quarter', 'This quarter'], ['this-year', 'This year'], ['custom', 'Custom dates']
] as const;
export type OverviewPreset = typeof overviewPresets[number][0];

function colomboDate(now: Date) {
  const parts = new Intl.DateTimeFormat('en', { timeZone: 'Asia/Colombo', year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(now);
  const values = Object.fromEntries(parts.map(part => [part.type, part.value]));
  return `${values.year}-${values.month}-${values.day}`;
}

export function overviewPresetRange(preset: Exclude<OverviewPreset, 'custom'>, now = new Date()): OverviewRange {
  const today = colomboDate(now);
  const utcDay = new Date(`${today}T00:00:00.000Z`);
  const monthStart = `${today.slice(0, 7)}-01`;
  if (preset === 'today') return { from: today, to: today };
  if (preset === 'yesterday') { const yesterday = shiftDate(today, -1); return { from: yesterday, to: yesterday }; }
  if (preset === 'last-2-days') return { from: shiftDate(today, -1), to: today };
  if (preset === 'last-7-days') return { from: shiftDate(today, -6), to: today };
  if (preset === 'this-week') return { from: shiftDate(today, 1 - (utcDay.getUTCDay() || 7)), to: today };
  if (preset === 'last-month') { const previousEnd = shiftDate(monthStart, -1); return { from: `${previousEnd.slice(0, 7)}-01`, to: previousEnd }; }
  if (preset === 'this-quarter') {
    const quarterStart = Math.floor(utcDay.getUTCMonth() / 3) * 3 + 1;
    return { from: `${today.slice(0, 4)}-${String(quarterStart).padStart(2, '0')}-01`, to: today };
  }
  if (preset === 'this-year') return { from: `${today.slice(0, 4)}-01-01`, to: today };
  return { from: monthStart, to: today };
}

export function defaultOverviewRange(now = new Date()): OverviewRange {
  return overviewPresetRange('today', now);
}

export function parseOverviewRange(from: string | null, to: string | null, now = new Date()): { range: OverviewRange; start: Date; endExclusive: Date; previous: OverviewRange; previousStart: Date; previousEndExclusive: Date } | null {
  const fallback = defaultOverviewRange(now);
  const range = from === null && to === null ? fallback : { from: from || '', to: to || '' };
  if (!DATE_PATTERN.test(range.from) || !DATE_PATTERN.test(range.to)) return null;
  const startDate = new Date(`${range.from}T00:00:00.000Z`);
  const endDate = new Date(`${range.to}T00:00:00.000Z`);
  if (!Number.isFinite(startDate.getTime()) || !Number.isFinite(endDate.getTime())) return null;
  if (startDate.toISOString().slice(0, 10) !== range.from || endDate.toISOString().slice(0, 10) !== range.to) return null;
  const dayCount = Math.floor((endDate.getTime() - startDate.getTime()) / DAY_MS) + 1;
  if (dayCount < 1 || dayCount > 366) return null;
  const start = new Date(`${range.from}T00:00:00.000${COLOMBO_OFFSET}`);
  const endExclusive = new Date(`${shiftDate(range.to, 1)}T00:00:00.000${COLOMBO_OFFSET}`);
  const previous = { from: shiftDate(range.from, -dayCount), to: shiftDate(range.from, -1) };
  const previousStart = new Date(`${previous.from}T00:00:00.000${COLOMBO_OFFSET}`);
  const previousEndExclusive = new Date(`${range.from}T00:00:00.000${COLOMBO_OFFSET}`);
  return { range, start, endExclusive, previous, previousStart, previousEndExclusive };
}
