import { businessDateToday } from '@/lib/timezone';

const monthPattern = /^(\d{4})-(\d{2})$/;
const datePattern = /^\d{4}-\d{2}-\d{2}$/;
const dayMilliseconds = 24 * 60 * 60 * 1000;

function dateKey(date: Date) {
  return date.toISOString().slice(0, 10);
}

function localMidnight(date: string) {
  return new Date(`${date}T00:00:00.000+05:30`);
}

function shiftMonth(month: string, amount: number) {
  const match = month.match(monthPattern)!;
  const shifted = new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1 + amount, 1));
  return `${shifted.getUTCFullYear()}-${String(shifted.getUTCMonth() + 1).padStart(2, '0')}`;
}

export function serviceCalendarMonth(requestedMonth?: string, now = new Date()) {
  const fallbackMonth = businessDateToday(now).slice(0, 7);
  const match = requestedMonth?.match(monthPattern);
  const requestedYear = match ? Number(match[1]) : 0;
  const requestedMonthNumber = match ? Number(match[2]) : 0;
  const validMonth = match && requestedYear >= 1000 && requestedYear <= 9998 && requestedMonthNumber >= 1 && requestedMonthNumber <= 12;
  const month = validMonth ? requestedMonth! : fallbackMonth;
  const [year, monthNumber] = month.split('-').map(Number);
  const first = new Date(Date.UTC(year, monthNumber - 1, 1));
  const mondayOffset = (first.getUTCDay() + 6) % 7;
  const gridStart = new Date(first.getTime() - mondayOffset * dayMilliseconds);
  const dates = Array.from({ length: 42 }, (_, index) => dateKey(new Date(gridStart.getTime() + index * dayMilliseconds)));
  const gridEndExclusive = dateKey(new Date(gridStart.getTime() + dates.length * dayMilliseconds));
  return {
    month,
    year,
    monthNumber,
    label: new Intl.DateTimeFormat('en-LK', { timeZone: 'Asia/Colombo', month: 'long', year: 'numeric' }).format(first),
    dates,
    firstDate: dateKey(first),
    lastDate: dateKey(new Date(Date.UTC(year, monthNumber, 0))),
    queryStart: localMidnight(dates[0]),
    queryEnd: localMidnight(gridEndExclusive),
    previousMonth: shiftMonth(month, -1),
    nextMonth: shiftMonth(month, 1)
  };
}

export function validCalendarDay(day: string | undefined, month: ReturnType<typeof serviceCalendarMonth>, now = new Date()) {
  if (day && datePattern.test(day) && month.dates.includes(day)) return day;
  const today = businessDateToday(now);
  return month.dates.includes(today) ? today : month.firstDate;
}

export function serviceCalendarDate(value: Date | string) {
  return businessDateToday(value instanceof Date ? value : new Date(value));
}
