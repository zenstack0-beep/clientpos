import { NextResponse } from 'next/server';
import { getAuthenticatedUser } from '@/lib/auth/current-user';
import { hasPermission } from '@/lib/auth/permissions';
import { serviceJobUpdateSchema } from '@/lib/validation/service';
import { applyServiceJobCommand, type ServiceJobRecord } from '@/modules/service/jobs';
import { serviceJobError } from '@/lib/http/service-job-error';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

function publicJob(job: ServiceJobRecord, canViewCosts: boolean) {
  return {
    id: job.id, divisionId: job.divisionId, jobNumber: job.jobNumber, customerId: job.customerId, customerName: job.customerName, customerPhone: job.customerPhone,
    ...(job.serviceLocationId ? { serviceLocationId: job.serviceLocationId } : {}),
    serviceLocationName: job.serviceLocationName, serviceAddress: job.serviceAddress, serviceType: job.serviceType,
    ...(job.scheduledAt ? { scheduledAt: job.scheduledAt.toISOString() } : {}),
    ...(job.assignedTechnicianId ? { assignedTechnicianId: job.assignedTechnicianId, assignedTechnicianName: job.assignedTechnicianName } : {}),
    description: job.description, status: job.status,
    ...(canViewCosts ? { materialCostTotal: job.materialCostTotal?.toString() || '0.00' } : {}),
    checklist: job.checklist.map(item => ({ id: item.id, label: item.label, completed: item.completed })),
    ...(job.latestNote ? { latestNote: job.latestNote } : {}),
    ...(job.customerAcknowledgement ? { customerAcknowledgementName: job.customerAcknowledgement.name, customerAcknowledgedAt: job.customerAcknowledgement.acknowledgedAt.toISOString() } : {}),
    revision: job.revision, createdAt: job.createdAt.toISOString(), updatedAt: job.updatedAt.toISOString()
  };
}

function originAllowed(request: Request) {
  const origin = request.headers.get('origin');
  if (!origin) return true;
  try { return new URL(origin).host === new URL(request.url).host; } catch { return false; }
}

export async function PATCH(request: Request, { params }: { params: Promise<{ jobId: string }> }) {
  if (!originAllowed(request)) return NextResponse.json({ error: 'Cross-origin request rejected.' }, { status: 403 });
  const context = await getAuthenticatedUser();
  if (!context) return NextResponse.json({ error: 'Please sign in again.' }, { status: 401 });
  if (!hasPermission(context.user.role, 'service.manage')) return NextResponse.json({ error: 'You do not have permission to update service jobs.' }, { status: 403 });
  const { jobId } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(jobId)) return NextResponse.json({ error: 'The service job ID is invalid.' }, { status: 400 });
  const raw = await request.text();
  if (Buffer.byteLength(raw) > 16_384) return NextResponse.json({ error: 'Service job update is too large.' }, { status: 413 });
  let body: unknown = null;
  try { body = JSON.parse(raw); } catch { /* schema below returns a safe response */ }
  const parsed = serviceJobUpdateSchema.safeParse(body);
  if (!parsed.success || parsed.data.jobId !== jobId) return NextResponse.json({ error: 'Check the service job changes.' }, { status: 400 });
  const session = context.database.client.startSession();
  try {
    let result: Awaited<ReturnType<typeof applyServiceJobCommand>> | undefined;
    await session.withTransaction(async () => {
      result = await applyServiceJobCommand(context.database, session, { id: context.user.id, name: context.user.name, role: context.user.role }, parsed.data);
    });
    return NextResponse.json({ job: publicJob(result!.job, hasPermission(context.user.role, 'accounting.read')), duplicate: result?.duplicate || false }, { headers: { 'Cache-Control': 'no-store' } });
  } catch (error) {
    return serviceJobError(error);
  } finally { await session.endSession(); }
}
