import { describe, expect, it } from 'vitest';
import { businessDateFor } from '@/lib/timezone';
import { serviceCalendarDate, serviceCalendarMonth, validCalendarDay } from '@/lib/service/calendar';

describe('aquarium service calendar', () => {
  it('builds a six-week Monday-first grid for leap February', () => {
    const month = serviceCalendarMonth('2024-02', new Date('2024-02-10T06:00:00.000Z'));
    expect(month.dates).toHaveLength(42);
    expect(month.dates[0]).toBe('2024-01-29');
    expect(month.dates[6]).toBe('2024-02-04');
    expect(month.dates[33]).toBe('2024-03-02');
    expect(month.firstDate).toBe('2024-02-01');
    expect(month.lastDate).toBe('2024-02-29');
    expect(month.label).toBe('February 2024');
  });

  it('queries the full visible grid using Asia/Colombo midnight boundaries', () => {
    const month = serviceCalendarMonth('2024-02');
    expect(month.queryStart.toISOString()).toBe('2024-01-28T18:30:00.000Z');
    expect(month.queryEnd.toISOString()).toBe('2024-03-10T18:30:00.000Z');
    expect(serviceCalendarDate(new Date('2024-02-28T19:00:00.000Z'))).toBe('2024-02-29');
    expect(businessDateFor(new Date('2024-02-28T19:00:00.000Z'))).toBe('2024-02-29');
  });

  it('falls back safely for invalid month/day input and supports month navigation', () => {
    const now = new Date('2024-02-28T19:00:00.000Z');
    const fallback = serviceCalendarMonth('2024-99', now);
    const month = serviceCalendarMonth('2024-02', now);
    expect(fallback.month).toBe('2024-02');
    expect(month.previousMonth).toBe('2024-01');
    expect(month.nextMonth).toBe('2024-03');
    expect(validCalendarDay('2024-02-31', month, now)).toBe('2024-02-29');
    expect(validCalendarDay('2024-03-03', month, now)).toBe('2024-03-03');
    expect(validCalendarDay('2024-04-01', month, now)).toBe('2024-02-29');
  });
});
