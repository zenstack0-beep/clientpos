import { describe, expect, it } from 'vitest';
import { pageHref, pagination } from '@/lib/pagination';

describe('dashboard list pagination', () => {
  it('lets users reach records past former list caps without moving financial totals into the page', () => {
    const rows = Array.from({ length: 1112 }, (_, index) => index + 1);
    const view = pagination('45', rows.length);
    expect(view).toEqual({ page: 45, totalPages: 45, total: 1112, pageSize: 25, offset: 1100, from: 1101, to: 1112 });
    expect(rows.slice(view.offset, view.offset + view.pageSize)).toHaveLength(12);
    expect(rows.reduce((sum, row) => sum + row, 0)).toBe(618828);
  });
  it('bounds malformed, repeated and out-of-range pages', () => {
    expect(pagination('-1', 0)).toMatchObject({ page: 1, from: 0, to: 0 });
    expect(pagination(['2', '999'], 99).page).toBe(2);
    expect(pagination('100000000000000000000000000000', 99).page).toBe(4);
    expect(pagination('1.25', 99).page).toBe(1);
  });
  it('preserves filters and other lists when paging an independent history', () => {
    const query = { status: 'low', locationId: 'a & b', page: '2', movementPage: '3', tag: ['a', 'b'] };
    const href = pageHref('/dashboard/inventory', query, 4, 'movementPage', 'stock-movements');
    const url = new URL(href, 'https://example.test');
    expect(url.searchParams.get('page')).toBe('2');
    expect(url.searchParams.get('movementPage')).toBe('4');
    expect(url.searchParams.get('locationId')).toBe('a & b');
    expect(url.searchParams.getAll('tag')).toEqual(['a', 'b']);
    expect(url.hash).toBe('#stock-movements');
    expect(pageHref('/dashboard/sales', { page: '2', from: '2026-12-01' }, 1)).toBe('/dashboard/sales?from=2026-12-01');
  });
});
