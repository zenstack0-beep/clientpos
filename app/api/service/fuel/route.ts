import { NextResponse } from 'next/server';
import { getAuthenticatedUser } from '@/lib/auth/current-user';
import { serviceFuelDraftSchema } from '@/lib/validation/service-fuel';
import { canRecordServiceFuel, recordServiceFuelExpense } from '@/modules/service/fuel-expenses';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

function response(data: unknown, status: number) {
  return NextResponse.json(data, { status, headers: { 'Cache-Control': 'no-store' } });
}

export async function POST(request: Request) {
  const origin = request.headers.get('origin');
  if (origin && origin !== new URL(request.url).origin) return response({ error: 'Cross-origin request rejected.' }, 403);
  const context = await getAuthenticatedUser();
  if (!context) return response({ error: 'Please sign in again.' }, 401);
  if (!canRecordServiceFuel(context.user.role)) return response({ error: 'Only authorized service managers can record fuel expenses.' }, 403);
  if (request.headers.get('content-type')?.split(';')[0]?.trim().toLowerCase() !== 'application/json') {
    return response({ error: 'Expected a JSON request.' }, 415);
  }
  const raw = await request.text();
  if (Buffer.byteLength(raw) > 4096) return response({ error: 'Fuel expense request is too large.' }, 413);
  let body: unknown = null;
  try { body = JSON.parse(raw); } catch { /* Validate below. */ }
  const draft = serviceFuelDraftSchema.safeParse(body);
  if (!draft.success) return response({ error: 'Check the date, vehicle, amount, litres and notes.' }, 400);
  try {
    const result = await recordServiceFuelExpense(context.database, context.user, draft.data);
    return response(result, result.duplicate ? 200 : 201);
  } catch (error) {
    if (error instanceof Error) {
      if (error.message === 'SERVICE_FUEL_FUTURE_DATE') return response({ error: 'A fuel expense can’t be dated in the future.' }, 400);
      if (error.message === 'SERVICE_FUEL_DUPLICATE_CONFLICT') return response({ error: 'This request ID already belongs to another entry. Check the fuel log before trying again.' }, 409);
      if (error.message === 'SERVICE_FUEL_FORBIDDEN') return response({ error: 'You can’t record service fuel expenses.' }, 403);
    }
    return response({ error: 'Could not confirm the fuel expense. Retry without changing the fields to avoid duplicate entries.' }, 500);
  }
}
