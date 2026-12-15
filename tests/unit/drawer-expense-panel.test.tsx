import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it, vi } from 'vitest';
import ExpensesPage from '@/app/dashboard/expenses/page';
import { pagination } from '@/lib/pagination';
import { readDrawerExpenses } from '@/modules/expenses/drawer-expenses';
import { requireUser } from '@/lib/auth/current-user';

vi.mock('@/lib/auth/current-user', () => ({ requireUser: vi.fn() }));
vi.mock('@/modules/expenses/drawer-expenses', () => ({ readDrawerExpenses: vi.fn() }));
vi.mock('@/modules/expenses/linked-sources', () => ({ readLinkedExpenseSources: vi.fn(async () => []) }));
vi.mock('@/modules/expenses/operating-expenses', () => ({
  canReadOperatingExpenses: (role: string) => role === 'accountant',
  canRecordOperatingExpenses: () => false,
  readManualExpenses: vi.fn(async () => ({ paging: { total: 0 }, activeCount: 0, amount: '50.01', rows: [] }))
}));

it('shows posted drawer history and totals without merging them with manual expenses', async () => {
  const database = { collection: () => ({ findOne: async () => null }) } as unknown as Awaited<ReturnType<typeof requireUser>>['database'];
  vi.mocked(requireUser).mockResolvedValue({ user: { name: 'Accountant', role: 'accountant' }, database } as Awaited<ReturnType<typeof requireUser>>);
  vi.mocked(readDrawerExpenses).mockResolvedValue({
    amount: '90.02', paging: pagination('1', 26),
    rows: [{ id: 'drawer-expense-1', amount: '12.99', date: '2026-12-14', note: 'QA petty cash', register: 'QA Shop counter', recordedBy: 'Cashier' }]
  });

  const html = renderToStaticMarkup(await ExpensesPage({ searchParams: Promise.resolve({
    division: 'aquarium-shop', from: '2026-12-13', to: '2026-12-14', drawerPage: '1'
  }) }));

  expect(readDrawerExpenses).toHaveBeenCalledWith(database, 'accountant', 'aquarium-shop', { from: '2026-12-13', to: '2026-12-14' }, '1');
  expect(html).toContain('Drawer expenses total</span><b>LKR 90.02');
  expect(html).toContain('Manual expenses total</span><b>LKR 50.01');
  expect(html).toContain('QA petty cash');
  expect(html).toContain('QA Shop counter');
  expect(html).toContain('drawerPage=2#drawer-expense-history');
  expect(html).not.toContain('LKR 140.03');
});
