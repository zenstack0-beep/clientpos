import { beforeEach, describe, expect, it, vi } from 'vitest';
import { getAuthenticatedUser } from '@/lib/auth/current-user';
import { persistStaffCommand } from '@/modules/staff/records';
import { POST } from '@/app/api/staff/route';

vi.mock('@/lib/auth/current-user', () => ({ getAuthenticatedUser: vi.fn() }));
vi.mock('@/modules/staff/records', () => ({ persistStaffCommand: vi.fn(), StaffRecordError: class extends Error {} }));

const request = (origin?: string) => new Request('https://blue-water.example/api/staff', {
  method: 'POST',
  ...(origin && { headers: { origin } }),
  body: JSON.stringify({ kind: 'employee', requestId: '4eb894ae-c3a1-4050-a97e-1f324360e5b1', divisionId: 'fish-farm', name: 'Sample' })
});
const context = (role: string) => ({ user: { role, id: 'sample' }, database: {} }) as Exclude<Awaited<ReturnType<typeof getAuthenticatedUser>>, null>;

beforeEach(() => { vi.clearAllMocks(); });

describe('private staff salary route', () => {
  it('blocks operators, technicians, cashiers and anonymous requests before looking up staff', async () => {
    vi.mocked(getAuthenticatedUser).mockResolvedValue(null);
    expect((await POST(request())).status).toBe(401);
    for (const role of ['cashier', 'fish-farm-operator', 'farm_operator', 'service_technician']) {
      vi.mocked(getAuthenticatedUser).mockResolvedValue(context(role));
      expect((await POST(request())).status).toBe(403);
    }
    expect(persistStaffCommand).not.toHaveBeenCalled();
  });

  it('only writes for accounting-authorized roles and returns no sensitive payload or cache storage', async () => {
    vi.mocked(persistStaffCommand).mockResolvedValue({ replayed: false });
    for (const role of ['owner', 'manager', 'accountant']) {
      vi.mocked(getAuthenticatedUser).mockResolvedValue(context(role));
      const response = await POST(request('https://blue-water.example'));
      expect(response.status).toBe(201);
      expect(response.headers.get('cache-control')).toBe('private, no-store');
      expect(await response.json()).toEqual({ replayed: false });
    }
    expect(persistStaffCommand).toHaveBeenCalledTimes(3);
    expect((await POST(request('https://other.example'))).status).toBe(403);
    expect(persistStaffCommand).toHaveBeenCalledTimes(3);
  });
});
