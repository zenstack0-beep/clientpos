import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it, vi } from 'vitest';
import { CashRegisterWorkspace } from '@/app/dashboard/cash-registers/cash-register-workspace';

vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh() {} }) }));
vi.mock('@/app/dashboard/cash-registers/counter-resume', () => ({ CounterResume: () => null }));

it('shows the expected closing cash without filling in the physical count', () => {
  const markup = renderToStaticMarkup(<CashRegisterWorkspace registers={[]} activeSession={{
    id: 'shift', divisionId: 'aquarium-shop', registerName: 'QA Shop drawer', cashierUserId: 'cashier', cashierName: 'QA cashier', status: 'open',
    openingCash: '1000.00', cashSales: '10000.00', cashReceipts: '0', cashPayments: '0', cashRefunds: '0',
    cashIn: '0', cashOut: '0', cashExpenses: '0', openedAt: '2026-12-14T02:00:00Z'
  }} sessions={[]} canReview={false} canMoveDrawer={false} canManageDevices={false} eligibleDevices={[]} assignmentEvents={[]} dailyReport={{
    date: '2026-12-14', divisionId: '', divisions: [], sessions: [],
    totals: { sessionCount: 0, awaitingReviewCount: 0, expectedCash: '0', countedCash: '0', variance: '0' }
  }} showDivisionReportFilter={false} canManageCounters={false} counterRows={[]} userId="cashier" role="cashier" />);
  const closeForm = markup.match(/<form class="cash-session-form cash-close-form">([\s\S]*?)<\/form>/)?.[1];
  expect(closeForm).toContain('Expected cash in drawer</span><b>LKR 11000.00');
  expect(closeForm).toMatch(/Actual cash counted<input[^>]*value=""/);
  expect(closeForm).not.toContain('Difference (counted');
});
