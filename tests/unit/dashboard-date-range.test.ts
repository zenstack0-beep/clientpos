import { describe, expect, it } from 'vitest';
import { defaultOverviewRange, parseOverviewRange } from '@/modules/dashboard/date-range';

describe('overview date filters', () => {
  it('defaults to the current month using the Colombo business date', () => {
    expect(defaultOverviewRange(new Date('2026-12-11T12:00:00.000Z'))).toEqual({ from: '2026-12-01', to: '2026-12-11' });
  });

  it('converts inclusive Colombo dates into an exclusive database range', () => {
    const parsed = parseOverviewRange('2026-12-11', '2026-12-11');
    expect(parsed?.start.toISOString()).toBe('2026-12-10T18:30:00.000Z');
    expect(parsed?.endExclusive.toISOString()).toBe('2026-12-11T18:30:00.000Z');
    expect(parsed?.previous).toEqual({ from: '2026-12-10', to: '2026-12-10' });
  });

  it('rejects invalid, reversed, and oversized date ranges', () => {
    expect(parseOverviewRange('2026-02-30', '2026-03-01')).toBeNull();
    expect(parseOverviewRange('2026-12-12', '2026-12-11')).toBeNull();
    expect(parseOverviewRange('2025-01-01', '2026-01-02')).toBeNull();
  });
});
