import { NextResponse } from 'next/server';
import { getAuthenticatedUser } from '@/lib/auth/current-user';
import { hasPermission } from '@/lib/auth/permissions';
import { serviceMaterialIssueSchema } from '@/lib/validation/service-materials';
import { issueServiceMaterialInTransaction } from '@/modules/service/materials';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
const noStoreHeaders = { 'Cache-Control': 'no-store' };

function originAllowed(request: Request) {
  const origin = request.headers.get('origin');
  if (!origin) return true;
  try { return new URL(origin).host === new URL(request.url).host; } catch { return false; }
}

function publicIssue(issue: Awaited<ReturnType<typeof issueServiceMaterialInTransaction>>['issue'], canViewCosts: boolean) {
  return {
    id: issue.id, jobId: issue.jobId, jobNumber: issue.jobNumber, divisionId: issue.divisionId, locationId: issue.locationId,
    productId: issue.productId, productName: issue.productName, sku: issue.sku, unitId: issue.unitId, unitName: issue.unitName,
    quantity: issue.quantity.toString(), status: issue.status, originMode: issue.originMode,
    ...(issue.usageKind ? { usageKind: issue.usageKind } : {}),
    ...(canViewCosts ? { unitCost: issue.unitCost.toString(), totalCost: issue.totalCost.toString() } : {}),
    occurredAt: issue.occurredAt.toISOString(), createdAt: issue.createdAt.toISOString()
  };
}

const errors: Record<string, [string, number]> = {
  SERVICE_MATERIAL_NOT_AUTHORIZED: ['Your role cannot issue service inventory.', 403],
  SERVICE_DIVISION_UNAVAILABLE: ['The Aquarium Service division is unavailable.', 409],
  SERVICE_INVENTORY_UNAVAILABLE: ['The Aquarium Service inventory location is unavailable.', 409],
  SERVICE_JOB_UNAVAILABLE: ['This service job is unavailable to your account.', 404],
  SERVICE_JOB_TERMINAL: ['Completed or cancelled jobs cannot receive material issues.', 409],
  SERVICE_MATERIAL_ID_CONFLICT: ['This material issue ID conflicts with an earlier record.', 409],
  SERVICE_MATERIAL_PRODUCT_UNAVAILABLE: ['Choose an active stocked product.', 409],
  SERVICE_MATERIAL_UNIT_UNAVAILABLE: ['The product unit is not configured.', 409],
  SERVICE_MATERIAL_QUANTITY_INVALID: ['Enter a positive quantity using this product unit precision.', 400],
  SERVICE_MATERIAL_CHANGED: ['The job changed on another device. Reload the job before retrying.', 409],
  INSUFFICIENT_STOCK: ['The requested quantity exceeds available service stock.', 409]
};

export async function POST(request: Request, { params }: { params: Promise<{ jobId: string }> }) {
  if (!originAllowed(request)) return NextResponse.json({ error: 'Cross-origin request rejected.' }, { status: 403, headers: noStoreHeaders });
  const context = await getAuthenticatedUser();
  if (!context) return NextResponse.json({ error: 'Please sign in again.' }, { status: 401, headers: noStoreHeaders });
  if (!hasPermission(context.user.role, 'service.manage') || !hasPermission(context.user.role, 'inventory.consume')) return NextResponse.json({ error: 'You do not have permission to issue service inventory.' }, { status: 403, headers: noStoreHeaders });
  const { jobId } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(jobId)) return NextResponse.json({ error: 'The service job ID is invalid.' }, { status: 400, headers: noStoreHeaders });
  const raw = await request.text();
  if (Buffer.byteLength(raw) > 16_384) return NextResponse.json({ error: 'Material issue request is too large.' }, { status: 413, headers: noStoreHeaders });
  let body: unknown = null;
  try { body = JSON.parse(raw); } catch { /* schema below returns a safe message */ }
  const parsed = serviceMaterialIssueSchema.safeParse(body);
  if (!parsed.success || parsed.data.jobId !== jobId) return NextResponse.json({ error: 'Check the service job, product, quantity, and material use.' }, { status: 400, headers: noStoreHeaders });

  const session = context.database.client.startSession();
  try {
    let result: Awaited<ReturnType<typeof issueServiceMaterialInTransaction>> | undefined;
    await session.withTransaction(async () => {
      result = await issueServiceMaterialInTransaction(context.database, session, { id: context.user.id, name: context.user.name, role: context.user.role }, parsed.data);
    });
    const canViewCosts = hasPermission(context.user.role, 'accounting.read');
    return NextResponse.json({ issue: publicIssue(result!.issue, canViewCosts), ...(canViewCosts ? { materialCostTotal: result!.materialCostTotal } : {}), duplicate: result!.duplicate }, {
      status: result!.duplicate ? 200 : 201, headers: noStoreHeaders
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : '';
    if (errors[message]) return NextResponse.json({ error: errors[message][0] }, { status: errors[message][1], headers: noStoreHeaders });
    if ((error as { code?: number }).code === 11000) return NextResponse.json({ error: 'This material issue or inventory movement already exists.' }, { status: 409, headers: noStoreHeaders });
    return NextResponse.json({ error: 'Material could not be issued. No inventory change was committed.' }, { status: 500, headers: noStoreHeaders });
  } finally { await session.endSession(); }
}
