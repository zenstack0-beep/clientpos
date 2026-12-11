import { describe, expect, it } from 'vitest';
import { readServiceWorklist, serviceJobHref, serviceWorklistFilter } from '@/lib/service/worklist';

describe('service worklist filters', () => {
  const now = new Date('2026-12-11T07:00:00.000Z');
  it('keeps overdue status and searches operator input literally', () => {
    const filter = serviceWorklistFilter(readServiceWorklist({ q: 'A.* (site)', status: 'overdue' }), now);
    expect(filter).toMatchObject({
      status: { $nin: ['completed', 'cancelled'] },
      scheduledAt: { $lt: now },
      $or: expect.arrayContaining([{ jobNumber: { $regex: 'A\\.\\* \\(site\\)', $options: 'i' } }])
    });
  });

  it('preserves a direct Calendar job link independently of the page', () => {
    const job = '68494236-23c7-4acb-8a36-d0d54bf88bdb';
    expect(serviceJobHref(job)).toBe(`/dashboard/service?job=${job}#${job}`);
    expect(serviceWorklistFilter(readServiceWorklist({ job, status: 'open', q: 'unrelated' }), now)).toEqual({ id: job });
  });

  it('rejects invalid status, job and multivalued search input', () => {
    expect(readServiceWorklist({ job: '\$ne', status: 'invented', q: ['wild'] })).toEqual({ jobId: '', status: 'all', search: '' });
  });
});
