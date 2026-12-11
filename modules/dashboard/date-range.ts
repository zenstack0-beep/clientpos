import type { OverviewRange } from './types';

const DAY_MS = 86_400_000;
const COLOMBO_OFFSET = '+05:30';
const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

function shiftDate(value: string, days: number): string {
  const date = new Date(`${value}T00:00:00.000Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

export function defaultOverviewRange(now = new Date()): OverviewRange {
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Colombo', year: 'numeric', month: '2-digit', day: '2-digit' }).format(now);
  return { from: `${today.slice(0, 7)}-01`, to: today };
}

export function parseOverviewRange(from: string | null, to: string | null, now = new Date()): { range: OverviewRange; start: Date; endExclusive: Date; previous: OverviewRange; previousStart: Date; previousEndExclusive: Date } | null {
  const fallback = defaultOverviewRange(now);
  const range = from === null && to === null ? fallback : { from: from || '', to: to || '' };
  if (!DATE_PATTERN.test(range.from) || !DATE_PATTERN.test(range.to)) return null;
  const startDate = new Date(`${range.from}T00:00:00.000Z`);
  const endDate = new Date(`${range.to}T00:00:00.000Z`);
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
