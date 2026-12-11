import { NextResponse } from 'next/server';
import { getAuthenticatedUser } from '@/lib/auth/current-user';
import { serviceContractError } from '@/lib/http/service-contract-error';
import { serviceContractCreateSchema } from '@/lib/validation/service-contracts';
import { createServiceContract } from '@/modules/service/contracts';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const isAdministrator = (role: string) => role === 'owner' || role === 'manager';
function originAllowed(request: Request) {
  const origin = request.headers.get('origin');
  if (!origin) return true;
  try { return new URL(origin).host === new URL(request.url).host; } catch { return false; }
}
function publicContract(row: Record<string, unknown>) {
  return { ...row, monthlyFee: String(row.monthlyFee), ...(row.endDate ? { endDate: String(row.endDate) } : {}) };
}

export async function GET(request: Request) {
  const context = await getAuthenticatedUser();
  if (!context) return NextResponse.json({ error: 'Please sign in again.' }, { status: 401 });
  if (!isAdministrator(context.user.role)) return NextResponse.json({ error: 'Only service managers and owners can view contracts.' }, { status: 403 });
  const customerId = new URL(request.url).searchParams.get('customerId');
  if (customerId && !/^[0-9a-f-]{36}$/i.test(customerId)) return NextResponse.json({ error: 'The customer ID is invalid.' }, { status: 400 });
  const contracts = await context.database.collection('service_contracts').find(customerId ? { customerId } : {}, {
    projection: { _id: 0, id: 1, contractNumber: 1, divisionId: 1, customerId: 1, customerName: 1, serviceLocationId: 1, serviceLocationName: 1, serviceAddress: 1, monthlyFee: 1, billingFrequency: 1, billingDay: 1, startDate: 1, endDate: 1, serviceFrequency: 1, assignedEmployeeId: 1, assignedEmployeeName: 1, paymentTerms: 1, status: 1, isCurrent: 1, revision: 1, suspendedAt: 1, suspensionReason: 1, cancelledAt: 1, cancellationReason: 1, createdAt: 1, updatedAt: 1 },
    sort: { startDate: -1, createdAt: -1 }, limit: 300
  }).toArray();
  return NextResponse.json({ contracts: contracts.map(row => publicContract(row as Record<string, unknown>)) }, { headers: { 'Cache-Control': 'no-store' } });
}

export async function POST(request: Request) {
  if (!originAllowed(request)) return NextResponse.json({ error: 'Cross-origin request rejected.' }, { status: 403 });
  const context = await getAuthenticatedUser();
  if (!context) return NextResponse.json({ error: 'Please sign in again.' }, { status: 401 });
  if (!isAdministrator(context.user.role)) return NextResponse.json({ error: 'Only service managers and owners can create contracts.' }, { status: 403 });
  const raw = await request.text();
  if (Buffer.byteLength(raw) > 16_384) return NextResponse.json({ error: 'Service contract request is too large.' }, { status: 413 });
  let body: unknown = null;
  try { body = JSON.parse(raw); } catch { /* schema returns a safe error */ }
  const parsed = serviceContractCreateSchema.safeParse(body);
  if (!parsed.success) return NextResponse.json({ error: 'Check the service contract details.' }, { status: 400 });
  const session = context.database.client.startSession();
  try {
    let result: Awaited<ReturnType<typeof createServiceContract>> | undefined;
    await session.withTransaction(async () => {
      result = await createServiceContract(context.database, session, { id: context.user.id, name: context.user.name, role: context.user.role }, parsed.data);
    });
    return NextResponse.json(result, { status: result?.duplicate ? 200 : 201, headers: { 'Cache-Control': 'no-store' } });
  } catch (error) { return serviceContractError(error); }
  finally { await session.endSession(); }
}
