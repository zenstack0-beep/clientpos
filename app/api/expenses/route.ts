import { NextResponse } from 'next/server';
import { getAuthenticatedUser } from '@/lib/auth/current-user';
import { expensePayloadSchema } from '@/lib/validation/operating-expenses';
import { canRecordOperatingExpenses, recordOperatingExpense } from '@/modules/expenses/operating-expenses';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

function response(data: unknown, status: number) {
  return NextResponse.json(data, { status, headers: { 'Cache-Control': 'private, no-store' } });
}

export async function POST(request: Request) {
  const origin = request.headers.get('origin');
  if (origin && origin !== new URL(request.url).origin) return response({ error: 'Cross-origin request rejected.' }, 403);
  const context = await getAuthenticatedUser();
  if (!context) return response({ error: 'Please sign in again.' }, 401);
  if (!canRecordOperatingExpenses(context.user.role)) return response({ error: 'You do not have permission to record expenses.' }, 403);
  if (request.headers.get('content-type')?.split(';')[0]?.trim().toLowerCase() !== 'application/json') {
    return response({ error: 'Expected a JSON request.' }, 415);
  }
  const raw = await request.text();
  if (Buffer.byteLength(raw) > 4096) return response({ error: 'Expense request is too large.' }, 413);
  let body: unknown = null;
  try { body = JSON.parse(raw); } catch { /* Validate below. */ }
  const draft = expensePayloadSchema.safeParse(body);
  if (!draft.success) return response({ error: draft.error.issues[0]?.message ?? 'Check your expense details.' }, 400);
  try {
    const result = await recordOperatingExpense(context.database, context.user, draft.data);
    return response({ duplicate: result.duplicate }, result.duplicate ? 200 : 201);
  } catch (error) {
    if (error instanceof Error) {
      if (error.message.startsWith('EXPENSE_CATEGORY_INVALID:')) return response({ error: error.message.slice('EXPENSE_CATEGORY_INVALID:'.length) }, 400);
      if (error.message === 'EXPENSE_FUTURE_DATE') return response({ error: 'An expense can’t be dated in the future.' }, 400);
      if (error.message === 'EXPENSE_DUPLICATE_CONFLICT') return response({ error: 'That request ID already belongs to another entry. Check expense history before retrying.' }, 409);
      if (error.message === 'EXPENSE_FORBIDDEN') return response({ error: 'You do not have permission to record expenses.' }, 403);
    }
    return response({ error: 'Could not confirm the expense. Retry with the same fields to avoid creating a duplicate.' }, 500);
  }
}
