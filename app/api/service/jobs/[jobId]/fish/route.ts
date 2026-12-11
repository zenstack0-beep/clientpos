import { NextResponse } from 'next/server';
import type { ClientSession, Db } from 'mongodb';
import { getAuthenticatedUser } from '@/lib/auth/current-user';
import { hasPermission } from '@/lib/auth/permissions';
import type { ServiceJobRecord } from '@/modules/service/jobs';
import { validateVisitSpecies, visitFishUpdate, type VisitFishRecord, type VisitFishView } from '@/modules/service/visit-fish';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const headers = { 'Cache-Control': 'no-store' };
const divisionId = 'aquarium-service' as const;
const visitStatuses = ['in_progress', 'completed'];
type Visit = Pick<ServiceJobRecord, 'id' | 'jobNumber' | 'customerId' | 'serviceLocationId' | 'assignedTechnicianId' | 'scheduledAt' | 'createdAt' | 'status'> & { visitFish?: VisitFishRecord };
type Actor = { id: string; role: string };
type Params = { params: Promise<{ jobId: string }> };
class InvalidVisitFish extends Error {}

const reply = (body: object, status = 200) => NextResponse.json(body, { status, headers });
const fail = (error: string, status: number) => reply({ error }, status);

function collection(database: Db) { return database.collection<Visit>('service_jobs'); }

async function authorizedJob(database: Db, actor: Actor, id: string, session?: ClientSession) {
  return collection(database).findOne({ id, divisionId, ...(actor.role === 'service_technician' ? { assignedTechnicianId: actor.id } : {}) }, {
    session, projection: { _id: 0, id: 1, jobNumber: 1, customerId: 1, serviceLocationId: 1, scheduledAt: 1, createdAt: 1, status: 1, visitFish: 1 }
  });
}

function visitAt(visit: Visit) { return visit.scheduledAt ?? visit.createdAt; }

async function adjacentVisit(database: Db, job: Visit, direction: 'previous' | 'next', session?: ClientSession) {
  const before = direction === 'previous';
  const sign = before ? -1 : 1;
  const operator = before ? '$lt' : '$gt';
  const date = visitAt(job);
  const [neighbor] = await collection(database).aggregate<Visit>([
    { $match: { divisionId, serviceLocationId: job.serviceLocationId, customerId: job.customerId, id: { $ne: job.id }, status: { $in: visitStatuses }, 'visitFish.entries.0': { $exists: true } } },
    { $addFields: { visitDate: { $ifNull: ['$scheduledAt', '$createdAt'] } } },
    { $match: { $or: [{ visitDate: { [operator]: date } }, { visitDate: date, id: { [operator]: job.id } }] } },
    { $sort: { visitDate: sign, id: sign } },
    { $limit: 1 },
    { $project: { _id: 0, jobNumber: 1, scheduledAt: 1, createdAt: 1, 'visitFish.entries': 1 } }
  ], { session }).toArray();
  return neighbor;
}

function view(job: Visit, previous?: Visit): VisitFishView {
  return {
    previous: previous ? { jobNumber: previous.jobNumber, visitedAt: visitAt(previous).toISOString(), entries: previous.visitFish?.entries || [] } : null,
    entries: job.visitFish?.entries || [],
    revision: job.visitFish?.revision || 0,
    canEdit: job.status === 'in_progress'
  };
}

export async function GET(_request: Request, { params }: Params) {
  const context = await getAuthenticatedUser();
  if (!context) return fail('Please sign in again.', 401);
  if (!hasPermission(context.user.role, 'service.manage')) return fail('You do not have permission to view visit fish.', 403);
  const { jobId } = await params;
  const job = await authorizedJob(context.database, context.user, jobId);
  if (!job) return fail('Service job not available.', 404);
  if (!job.serviceLocationId) return fail('Fish history requires a saved customer site.', 409);
  return reply(view(job, await adjacentVisit(context.database, job, 'previous')));
}

export async function PUT(request: Request, { params }: Params) {
  const origin = request.headers.get('origin');
  if (origin && origin !== new URL(request.url).origin) return fail('Cross-origin request rejected.', 403);
  const context = await getAuthenticatedUser();
  if (!context) return fail('Please sign in again.', 401);
  if (!hasPermission(context.user.role, 'service.manage')) return fail('You do not have permission to record visit fish.', 403);
  const { jobId } = await params;
  const raw = await request.text();
  if (Buffer.byteLength(raw) > 12000) return fail('The fish record is too large.', 413);
  let payload: unknown;
  try { payload = JSON.parse(raw); } catch { return fail('Check the species names and whole-number quantities.', 400); }
  const parsed = visitFishUpdate.safeParse(payload);
  if (!parsed.success) return fail('Check the species names and whole-number quantities.', 400);
  const { entries, expectedRevision } = parsed.data;
  const { database, user } = context;
  const session = database.client.startSession();
  try {
    return await session.withTransaction(async () => {
      const job = await authorizedJob(database, user, jobId, session);
      if (!job) return fail('Service job not available.', 404);
      if (!job.serviceLocationId) return fail('Fish history requires a saved customer site.', 409);
      if (job.status !== 'in_progress') return fail('Only an in-progress visit accepts fish changes.', 409);
      if (expectedRevision !== (job.visitFish?.revision || 0)) return fail('This list was updated elsewhere. Reload fish tracking and try again.', 409);
      // Serialize editors at the same site so adjacent checks cannot both pass on stale lists.
      const site = await database.collection<{ id: string; customerId: string; visitFishLock?: number }>('service_locations')
        .updateOne({ id: job.serviceLocationId, customerId: job.customerId }, { $inc: { visitFishLock: 1 } }, { session });
      if (!site.matchedCount) return fail('The saved customer site is unavailable.', 409);
      const previous = await adjacentVisit(database, job, 'previous', session);
      const next = await adjacentVisit(database, job, 'next', session);
      const invalid = validateVisitSpecies(entries, previous?.visitFish?.entries || [], next?.visitFish?.entries || []);
      if (invalid) throw new InvalidVisitFish(invalid);
      const visitFish: VisitFishRecord = { revision: expectedRevision + 1, entries, recordedByUserId: user.id, recordedAt: new Date() };
      await collection(database).updateOne({ id: job.id, divisionId }, { $set: { visitFish } }, { session });
      return reply(view({ ...job, visitFish }, previous));
    });
  } catch (error) {
    if (error instanceof InvalidVisitFish) return fail(error.message, 409);
    return fail('The fish list could not be saved. Reconnect and try again.', 503);
  } finally { await session.endSession(); }
}
