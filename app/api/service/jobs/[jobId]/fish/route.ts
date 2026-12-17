import { createHash } from 'node:crypto';
import { NextResponse } from 'next/server';
import type { ClientSession, Db } from 'mongodb';
import { getAuthenticatedUser } from '@/lib/auth/current-user';
import { hasPermission } from '@/lib/auth/permissions';
import { applyServiceJobCommand, type ServiceJobRecord } from '@/modules/service/jobs';
import { speciesKey, visitFishMovement, type VisitFishEntry, type VisitFishRecord, type VisitFishStockView } from '@/modules/service/visit-fish';
import { checkVisitFishReplay, farmFishOptions, saveVisitFishMovement, siteFishOptions, visitFishAudit, VisitFishStockConflict } from '@/modules/service/visit-fish-stock';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const headers = { 'Cache-Control': 'no-store' };
const divisionId = 'aquarium-service' as const;
const visitStatuses = ['in_progress', 'completed'];
type Visit = Pick<ServiceJobRecord, 'id' | 'jobNumber' | 'customerId' | 'serviceLocationId' | 'assignedTechnicianId' | 'scheduledAt' | 'createdAt' | 'status' | 'revision'> & { visitFish?: VisitFishRecord };
type Actor = { id: string; role: string };
type Params = { params: Promise<{ jobId: string }> };
type Scope = { serviceLocationId: string; customerId: string };

const reply = (body: object, status = 200) => NextResponse.json(body, { status, headers });
const fail = (error: string, status: number) => reply({ error }, status);

function collection(database: Db) { return database.collection<Visit>('service_jobs'); }

async function authorizedJob(database: Db, actor: Actor, id: string, session?: ClientSession) {
  return collection(database).findOne({ id, divisionId, ...(actor.role === 'service_technician' ? { assignedTechnicianId: actor.id } : {}) }, {
    session, projection: { _id: 0, id: 1, jobNumber: 1, customerId: 1, serviceLocationId: 1, scheduledAt: 1, createdAt: 1, status: 1, revision: 1, visitFish: 1 }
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

function scopeOf(job: Visit): Scope | null {
  return job.serviceLocationId ? { serviceLocationId: job.serviceLocationId, customerId: job.customerId } : null;
}

async function view(database: Db, job: Visit, scope: Scope, actor: Actor, duplicate = false): Promise<VisitFishStockView> {
  const canConsume = hasPermission(actor.role, 'inventory.consume');
  const canEdit = job.status === 'in_progress' && canConsume;
  const canStartVisit = canConsume && ['pending', 'scheduled', 'assigned'].includes(job.status);
  const [previous, farmBatches, siteStock, movements] = await Promise.all([
    adjacentVisit(database, job, 'previous'),
    canEdit || canStartVisit ? farmFishOptions(database) : Promise.resolve([]),
    siteFishOptions(database, scope),
    visitFishAudit(database, scope, job.id)
  ]);
  return {
    previous: previous ? { jobNumber: previous.jobNumber, visitedAt: visitAt(previous).toISOString(), entries: previous.visitFish?.entries || [] } : null,
    entries: job.visitFish?.entries || [],
    revision: job.visitFish?.revision || 0,
    canEdit, canStartVisit, jobRevision: job.revision, jobInProgress: job.status === 'in_progress', farmBatches, siteStock, movements, ...(duplicate ? { duplicate: true } : {})
  };
}

function mergeEntries(existing: VisitFishEntry[], added: VisitFishEntry[]): VisitFishEntry[] {
  const totals = new Map<string, VisitFishEntry>();
  for (const row of [...existing, ...added]) {
    const key = speciesKey(row.species);
    const saved = totals.get(key);
    const quantity = (saved?.quantity || 0) + row.quantity;
    if (!Number.isSafeInteger(quantity)) throw new VisitFishStockConflict('The visit quantity would exceed its supported limit.');
    totals.set(key, { species: saved?.species || row.species, quantity });
  }
  return [...totals.values()];
}

export async function GET(_request: Request, { params }: Params) {
  const context = await getAuthenticatedUser();
  if (!context) return fail('Please sign in again.', 401);
  if (!hasPermission(context.user.role, 'service.manage')) return fail('You do not have permission to view visit fish.', 403);
  const { jobId } = await params;
  const job = await authorizedJob(context.database, context.user, jobId);
  if (!job) return fail('Service job not available.', 404);
  const scope = scopeOf(job);
  if (!scope) return fail('Fish history requires a saved customer site.', 409);
  return reply(await view(context.database, job, scope, context.user));
}

export async function PUT() {
  return NextResponse.json({ error: 'Manual fish lists are read-only. Use a farm-to-site stock movement instead.' }, { status: 405, headers: { ...headers, Allow: 'GET, POST' } });
}

export async function POST(request: Request, { params }: Params) {
  const origin = request.headers.get('origin');
  if (origin && origin !== new URL(request.url).origin) return fail('Cross-origin request rejected.', 403);
  const context = await getAuthenticatedUser();
  if (!context) return fail('Please sign in again.', 401);
  if (!hasPermission(context.user.role, 'service.manage') || !hasPermission(context.user.role, 'inventory.consume')) {
    return fail('You do not have permission to move fish for this visit.', 403);
  }
  const { jobId } = await params;
  const raw = await request.text();
  if (Buffer.byteLength(raw) > 18000) return fail('The fish movement is too large.', 413);
  let payload: unknown;
  try { payload = JSON.parse(raw); } catch { return fail('Check the selected batches, holdings and whole-number quantities.', 400); }
  const parsed = visitFishMovement.safeParse(payload);
  if (!parsed.success) return fail('Check the selected batches, holdings and whole-number quantities. A note is required for replacements and customer requests.', 400);
  const command = parsed.data;
  const { database, user } = context;
  const session = database.client.startSession();
  try {
    const outcome = await session.withTransaction(async () => {
      let job = await authorizedJob(database, user, jobId, session);
      if (!job) return { response: fail('Service job not available.', 404) };
      const scope = scopeOf(job);
      if (!scope) return { response: fail('Fish movements require a saved customer site.', 409) };
      if (await checkVisitFishReplay(database, session, scope, job.id, user.id, command)) return { job, scope, duplicate: true };
      const shouldStart = Boolean(command.startVisit && ['pending','scheduled','assigned'].includes(job.status));
      if (job.status !== 'in_progress' && !shouldStart) return { response: fail('Only an in-progress visit accepts fish movements.', 409) };
      if (command.expectedRevision !== (job.visitFish?.revision || 0)) return { response: fail('This visit was updated elsewhere. Reload fish tracking and try again.', 409) };
      // Same-site edits conflict and retry against fresh adjacent visits and holding balances.
      const site = await database.collection<{ id: string; customerId: string; active: boolean; visitFishLock?: number }>('service_locations')
        .updateOne({ id: scope.serviceLocationId, customerId: scope.customerId, active: true }, { $inc: { visitFishLock: 1 } }, { session });
      if (!site.matchedCount) return { response: fail('The saved customer site is inactive or unavailable.', 409) };
      const checkRotation = command.placements.some(row => row.purpose === 'rotation');
      const previous = checkRotation ? await adjacentVisit(database, job, 'previous', session) : undefined;
      const next = checkRotation ? await adjacentVisit(database, job, 'next', session) : undefined;
      if (shouldStart) {
        const hex = createHash('sha256').update('fish-visit-start:' + command.operationId).digest('hex');
        const eventId = `${hex.slice(0,8)}-${hex.slice(8,12)}-4${hex.slice(13,16)}-8${hex.slice(17,20)}-${hex.slice(20,32)}`;
        const started = await applyServiceJobCommand(database, session, user, {
          action: 'update', jobId: job.id, eventId, divisionId, expectedRevision: job.revision,
          status: 'in_progress', originMode: 'online'
        });
        job = { ...job, status: started.job.status, revision: started.job.revision };
      }
      const placed = await saveVisitFishMovement(database, session, scope, job.id, user.id, command, previous?.visitFish?.entries || [], next?.visitFish?.entries || []);
      const visitFish: VisitFishRecord = {
        revision: command.expectedRevision + 1, entries: placed.length ? mergeEntries(job.visitFish?.entries || [], placed) : job.visitFish?.entries || [],
        recordedByUserId: user.id, recordedAt: new Date()
      };
      const changed = await collection(database).updateOne({ id: job.id, divisionId, status: 'in_progress' }, { $set: { visitFish } }, { session });
      if (changed.matchedCount !== 1) throw new VisitFishStockConflict('The visit changed before the movement could be recorded.');
      return { job: { ...job, visitFish }, scope, duplicate: false };
    });
    if (outcome.response) return outcome.response;
    return reply(await view(database, outcome.job!, outcome.scope!, user, outcome.duplicate));
  } catch (error) {
    if (error instanceof Error && ['SERVICE_JOB_CHANGED','SERVICE_JOB_TRANSITION_INVALID','SERVICE_JOB_TERMINAL','SERVICE_DIVISION_UNAVAILABLE'].includes(error.message)) {
      return fail('The job changed or is unavailable. Refresh and check its status.', 409);
    }
    if (error instanceof VisitFishStockConflict) return fail(error.message, 409);
    if (typeof error === 'object' && error && 'code' in error && error.code === 11000) return fail('That operation is already recorded or still posting. Retry without changing it.', 503);
    return fail('The fish movement could not be confirmed. Reconnect and retry the same operation.', 503);
  } finally { await session.endSession(); }
}
