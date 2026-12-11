import { beforeEach, describe, expect, it, vi } from 'vitest';
import { speciesKey, visitFishUpdate } from '@/modules/service/visit-fish';
import { GET, PUT } from '@/app/api/service/jobs/[jobId]/fish/route';

const auth = vi.hoisted(() => vi.fn());
vi.mock('@/lib/auth/current-user', () => ({ getAuthenticatedUser: auth }));

const day = (day: number) => new Date(Date.UTC(2026, 11, day));
type Visit = {
  id: string; jobNumber: string; serviceLocationId: string; customerId: string; assignedTechnicianId: string;
  divisionId: string; status: string; scheduledAt?: Date; createdAt: Date;
  visitFish?: { revision: number; entries: Array<{ species: string; quantity: number }> };
};
const visit = (id: string, site: string, date: number, species?: string, status = 'in_progress'): Visit => ({
  id, jobNumber: id, serviceLocationId: site, customerId: 'customer', assignedTechnicianId: 'tech',
  divisionId: 'aquarium-service', status, scheduledAt: day(date), createdAt: day(1),
  ...(species ? { visitFish: { revision: 1, entries: [{ species, quantity: 4 }] } } : {})
});
const body = (id: string, species: string, expectedRevision = 0) => new Request(`https://example.test/api/service/jobs/${id}/fish`, {
  method: 'PUT', headers: { origin: 'https://example.test' }, body: JSON.stringify({ entries: [{ species, quantity: 2 }], expectedRevision })
});
const params = (jobId: string) => ({ params: Promise.resolve({ jobId }) });
const get = (id: string) => GET(new Request('https://example.test'), params(id));

function fixture(visits: Visit[], role = 'owner', userId = 'owner') {
  const findOne = vi.fn(async (filter: Partial<Visit>) => visits.find(row => Object.entries(filter).every(([key, value]) => row[key as keyof Visit] === value)) || null);
  const aggregate = vi.fn(([initial, , neighbor, sort]: Array<Record<string, Record<string, unknown>>>) => ({
    toArray: async () => {
      const filter = initial.$match as { serviceLocationId: string; customerId: string; id: { $ne: string }; status: { $in: string[] }; 'visitFish.entries.0'?: { $exists: boolean } };
      const relative = (neighbor.$match.$or as Array<{ visitDate: Record<string, Date> }>)[0].visitDate;
      const date = Object.values(relative)[0];
      const compare = (a: Visit, b: Visit) => Number(a.scheduledAt || a.createdAt) - Number(b.scheduledAt || b.createdAt) || a.id.localeCompare(b.id);
      const relativeTo = { id: filter.id.$ne, scheduledAt: date, createdAt: date } as Visit;
      return visits.filter(row => row.id !== filter.id.$ne && row.customerId === filter.customerId && row.serviceLocationId === filter.serviceLocationId &&
        filter.status.$in.includes(row.status) && (!filter['visitFish.entries.0']?.$exists || Boolean(row.visitFish?.entries.length)) && compare(row, relativeTo) * Number(sort.$sort.visitDate) > 0)
        .sort((a, b) => compare(a, b) * Number(sort.$sort.visitDate)).slice(0, 1);
    }
  }));
  const save = vi.fn(async ({ id }: { id: string }, patch: { $set: { visitFish: Visit['visitFish'] } }) => {
    visits.find(row => row.id === id)!.visitFish = patch.$set.visitFish;
    return { matchedCount: 1 };
  });
  const lock = vi.fn(async () => ({ matchedCount: 1 }));
  const session = { withTransaction: async (action: () => Promise<unknown>) => action(), endSession: async () => undefined };
  auth.mockResolvedValue({
    user: { id: userId, role },
    database: { collection: (name: string) => name === 'service_locations' ? { updateOne: lock } : { findOne, aggregate, updateOne: save }, client: { startSession: () => session } }
  });
  return { save, lock };
}

beforeEach(() => auth.mockReset());

describe('saved-site visit fish', () => {
  it('normalizes Unicode, case and separators and validates positive whole-number quantities', () => {
    expect(speciesKey('　ＢＬＵＥ－green  Chromis ')).toBe(speciesKey('blue green chromis'));
    expect(visitFishUpdate.safeParse({ expectedRevision: 0, entries: [{ species: 'Guppy', quantity: 1.5 }] }).success).toBe(false);
    expect(visitFishUpdate.safeParse({ expectedRevision: 0, entries: [{ species: 'Guppy', quantity: 0 }] }).success).toBe(false);
  });

  it('shows the last visit with fish for the same saved site, and blocks a normalized species repeat', async () => {
    const other = visit('other-location', 'branch-b', 10, 'Tetra', 'completed');
    const cancelled = visit('cancelled', 'branch-a', 10, 'Betta', 'cancelled');
    const previous = visit('previous', 'branch-a', 8, 'Blue-green Chromis', 'completed');
    const current = visit('current', 'branch-a', 11);
    const { save } = fixture([other, cancelled, previous, current]);
    expect(await (await get(current.id)).json()).toMatchObject({ previous: { jobNumber: previous.id, entries: [{ species: 'Blue-green Chromis', quantity: 4 }] } });
    expect((await PUT(body(current.id, ' ＢＬＵＥ green chromis '), params(current.id))).status).toBe(409);
    expect(save).not.toHaveBeenCalled();
    expect((await PUT(body(current.id, 'Tetra'), params(current.id))).status).toBe(200);
    expect(current.visitFish?.entries).toEqual([{ species: 'Tetra', quantity: 2 }]);
    expect((await PUT(body(current.id, 'Betta'), params(current.id))).status).toBe(409);
  });

  it('keeps the last fish record across cleaning-only visits and guards the next fish list', async () => {
    const older = visit('older', 'branch-a', 3, 'Tetra', 'completed');
    const empty = visit('empty', 'branch-a', 4, undefined, 'completed');
    const current = visit('current', 'branch-a', 8);
    const next = visit('next', 'branch-a', 10, 'Guppy');
    fixture([older, empty, current, next]);
    expect(await (await get(current.id)).json()).toMatchObject({ previous: { jobNumber: older.id, entries: [{ species: 'Tetra', quantity: 4 }] } });
    expect((await PUT(body(current.id, 'Guppy'), params(current.id))).status).toBe(409);
    expect((await PUT(body(current.id, 'Tetra'), params(current.id))).status).toBe(409);
    expect((await PUT(body(current.id, 'Betta'), params(current.id))).status).toBe(200);
  });

  it('does not expose another technician’s jobs or allow fish writes to unlinked or completed jobs', async () => {
    const current = visit('current', 'branch-a', 11);
    fixture([current], 'service_technician', 'another');
    expect((await get(current.id)).status).toBe(404);
    expect((await PUT(body(current.id, 'Guppy'), params(current.id))).status).toBe(404);
    fixture([current], 'service_technician', 'tech');
    expect((await get(current.id)).status).toBe(200);
    current.status = 'completed';
    expect((await PUT(body(current.id, 'Guppy'), params(current.id))).status).toBe(409);
    current.serviceLocationId = '';
    expect((await get(current.id)).status).toBe(409);
    fixture([current], 'cashier');
    expect((await get(current.id)).status).toBe(403);
  });
});
