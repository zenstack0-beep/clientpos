import type { Db } from 'mongodb';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ModuleDashboard } from '@/app/dashboard/overview/module-dashboard';
import { loadOverviewSummary } from '@/modules/dashboard/overview';

vi.mock('@/modules/dashboard/overview', () => ({ loadOverviewSummary: vi.fn() }));

const load = vi.mocked(loadOverviewSummary);
const findOne = vi.fn();
const database = { collection: vi.fn(() => ({ findOne })) } as unknown as Db;
const owner = { id: 'owner-test', name: 'Test Owner', role: 'owner' };
const tech = { id: 'tech-test', name: 'Test Technician', role: 'service_technician' };
function fixture(financial = true) {
  return {
    generatedAt: '2026-12-13T06:00:00.000Z',
    range: { from: '2026-12-01', to: '2026-12-13' },
    operations: {
      farm: { activeTanks: 2, liveFish: 42, batches: 3, produced: '18', mortalityQuantity: '1' },
      service: { openJobs: 4, upcomingJobs: 2, overdueJobs: 1 }
    },
    financial: financial ? { serviceFinance: { netInvoiced: '12000.00', netPayments: '7500.00', outstanding: '4500.00' } } : null
  } as Awaited<ReturnType<typeof load>>;
}

describe('module dashboards', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    findOne.mockResolvedValue(null);
  });

  it('shows Farm figures only and passes the Farm activity dates to the report', async () => {
    load.mockResolvedValueOnce(fixture());
    const html = renderToStaticMarkup(await ModuleDashboard({ database, user: owner, divisionId: 'fish-farm', from: '2026-12-01', to: '2026-12-13' }));
    expect(load).toHaveBeenCalledWith(database, owner, { divisionId: 'fish-farm', from: '2026-12-01', to: '2026-12-13', locationId: null });
    expect(html).toContain('Fish Farm dashboard');
    expect(html).toContain('>42<');
    for (const label of ['Today', 'This week', 'This month', 'This year', 'Apply range']) expect(html).toContain(label);
    expect(html).not.toContain('Service income');
    expect(findOne).not.toHaveBeenCalled();
  });

  it('labels dated Farm credit sales separately from the all-date outstanding balance', async () => {
    load.mockResolvedValueOnce(fixture());
    const html = renderToStaticMarkup(await ModuleDashboard({
      database, user: owner, divisionId: 'fish-farm',
      farmCredit: { periodCount: 2, periodSales: '1900.00', openCount: 2, outstanding: '620.55' }
    }));
    for (const value of ['Farm credit sales', '1,900.00', 'Farm payments still due', '620.55', 'across all dates', 'farmSales=credit', 'from=2026-12-01']) expect(html).toContain(value);
    expect(html).not.toContain('Service income');
  });

  it('shows Service income, payments, balance and jobs, not Shop or Farm figures', async () => {
    load.mockResolvedValueOnce(fixture());
    const html = renderToStaticMarkup(await ModuleDashboard({ database, user: owner, divisionId: 'aquarium-service' }));
    expect(load).toHaveBeenCalledWith(database, owner, { divisionId: 'aquarium-service', from: null, to: null, locationId: null });
    for (const value of ['12,000.00', '7,500.00', '4,500.00', 'Open jobs']) expect(html).toContain(value);
    expect(html).not.toContain('Fish produced');
  });

  it('keeps Service financial figures out of technician views', async () => {
    load.mockResolvedValueOnce(fixture(false));
    const html = renderToStaticMarkup(await ModuleDashboard({ database, user: tech, divisionId: 'aquarium-service' }));
    expect(html).toContain('Open jobs');
    expect(html).not.toContain('Service income');
    expect(findOne).not.toHaveBeenCalled();
  });

  it('adds income, expenses and profit without replacing operational cards', async () => {
    const summary = fixture();
    summary.financial!.divisionPerformance = {
      grossSales: '100.00', salesReturns: '5.00', otherIncome: '0.00', income: '95.00', directCosts: '10.00',
      salary: '15.00', manualExpenses: '3.00', drawerExpenses: '0.00', diesel: '0.00', otherCosts: '0.00',
      expenses: '28.00', profit: '67.00', manualCategories: [{ id: 'transport', label: 'Transport', amount: '3.00' }]
    };
    load.mockResolvedValueOnce(summary);
    const html = renderToStaticMarkup(await ModuleDashboard({ database, user: owner, divisionId: 'fish-farm' }));
    for (const item of ['>Income<', '>Expenses<', '>Profit<', '95.00', '28.00', '67.00', 'Fish produced']) expect(html).toContain(item);
    expect(html).not.toContain('Transport');
    expect(html.match(/aria-expanded="false"/g)).toHaveLength(2);
  });

  it('renders dashboard profit from the visible expense basis, not the posted profit', async () => {
    const summary = fixture();
    summary.financial!.divisionPerformance = {
      grossSales: '149090.00', salesReturns: '0.00', otherIncome: '0.00', income: '149090.00', directCosts: '27000.00',
      salary: '1265.00', manualExpenses: '11050.50', drawerExpenses: '0.00', diesel: '0.00', otherCosts: '8900.00',
      expenses: '48215.50', profit: '100874.50', dashboardExpenses: '118235.50', manualCategories: []
    };
    load.mockResolvedValueOnce(summary);
    const html = renderToStaticMarkup(await ModuleDashboard({ database, user: owner, divisionId: 'fish-farm' }));
    expect(html).toContain('Profit (dashboard)');
    expect(html).toContain('LKR 149,090.00');
    expect(html).toContain('LKR 118,235.50');
    expect(html).toContain('LKR 30,854.50');
    expect(html).not.toContain('LKR 100,874.50');
  });

  it('leaves the existing tools available if dashboard data fails', async () => {
    load.mockRejectedValueOnce(new Error('report unavailable'));
    const html = renderToStaticMarkup(await ModuleDashboard({ database, user: owner, divisionId: 'fish-farm' }));
    expect(html).toContain('You can still use the tools below');
  });
});
