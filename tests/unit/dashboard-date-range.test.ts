import { describe, expect, it } from 'vitest';
import { defaultOverviewRange, overviewPresetRange, parseOverviewRange } from '@/modules/dashboard/date-range';

describe('overview date filters', () => {
  it('defaults to today using the Colombo business date', () => {
    expect(defaultOverviewRange(new Date('2026-12-11T12:00:00.000Z'))).toEqual({ from: '2026-12-11', to: '2026-12-11' });
  });

  it('converts inclusive Colombo dates into an exclusive database range', () => {
    const parsed = parseOverviewRange('2026-12-11', '2026-12-11');
    expect(parsed?.start.toISOString()).toBe('2026-12-10T18:30:00.000Z');
    expect(parsed?.endExclusive.toISOString()).toBe('2026-12-11T18:30:00.000Z');
    expect(parsed?.previous).toEqual({ from: '2026-12-10', to: '2026-12-10' });
  });

  it('uses Colombo business days for quick periods and starts weeks on Monday', () => {
    const now = new Date('2026-12-13T19:00:00.000Z');
    expect(overviewPresetRange('today', now)).toEqual({ from: '2026-12-14', to: '2026-12-14' });
    expect(overviewPresetRange('last-2-days', now)).toEqual({ from: '2026-12-13', to: '2026-12-14' });
    expect(overviewPresetRange('last-7-days', now)).toEqual({ from: '2026-12-08', to: '2026-12-14' });
    expect(overviewPresetRange('this-week', now)).toEqual({ from: '2026-12-14', to: '2026-12-14' });
    expect(overviewPresetRange('this-month', now)).toEqual({ from: '2026-12-01', to: '2026-12-14' });
    expect(overviewPresetRange('last-month', now)).toEqual({ from: '2026-11-01', to: '2026-11-30' });
    expect(overviewPresetRange('last-2-days', new Date('2027-01-01T00:00:00Z'))).toEqual({ from: '2026-12-31', to: '2027-01-01' });
  });

  it('rejects invalid, reversed, and oversized date ranges', () => {
    expect(parseOverviewRange('2026-13-01', '2026-03-01')).toBeNull();
    expect(parseOverviewRange('2026-02-30', '2026-03-01')).toBeNull();
    expect(parseOverviewRange('2026-12-12', '2026-12-11')).toBeNull();
    expect(parseOverviewRange('2025-01-01', '2026-01-02')).toBeNull();
  });
});
