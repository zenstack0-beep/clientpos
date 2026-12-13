import { beforeEach, describe, expect, it, vi } from 'vitest';
import DashboardPage from '@/app/dashboard/page';
import { requireUser } from '@/lib/auth/current-user';
import { loadOverviewSummary } from '@/modules/dashboard/overview';

vi.mock('@/lib/auth/current-user', () => ({ requireUser: vi.fn() }));
vi.mock('@/app/dashboard/overview/overview-dashboard', () => ({ OverviewDashboard: () => null }));
vi.mock('@/modules/dashboard/overview', async importOriginal => {
  const actual = await importOriginal<typeof import('@/modules/dashboard/overview')>();
  return { ...actual, loadOverviewSummary: vi.fn() };
});

const lookup = vi.fn();
const business = vi.fn();
const collection = vi.fn((name: string) => ({ findOne: name === 'divisions' ? lookup : business }));
const database = { collection };
const read = vi.mocked(loadOverviewSummary);
const user = (role: string) => ({ id: 'test-user', name: 'Test user', role });
function signIn(role: string) {
  vi.mocked(requireUser).mockResolvedValueOnce({ database, user: user(role) } as unknown as Awaited<ReturnType<typeof requireUser>>);
}
beforeEach(() => {
  vi.clearAllMocks();
  business.mockResolvedValue({ name: 'Blue Water test' });
  lookup.mockResolvedValue({ id: 'aquarium-shop' });
});
describe('Shop landing dashboard', () => {
  it('defaults the owner to the active Shop division instead of combining divisions', async () => {
    signIn('owner');
    await DashboardPage();
    expect(lookup).toHaveBeenCalledWith({ id: 'aquarium-shop', active: true }, expect.anything());
    expect(read).toHaveBeenCalledWith(database, user('owner'), { from: null, to: null, divisionId: 'aquarium-shop', locationId: null });
  });
  it('does not try to force shop permissions on a technician', async () => {
    signIn('service_technician');
    await DashboardPage();
    expect(lookup).not.toHaveBeenCalled();
    expect(read).toHaveBeenCalledWith(database, user('service_technician'), { from: null, to: null, divisionId: null, locationId: null });
  });
});
