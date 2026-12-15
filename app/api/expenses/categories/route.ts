import { NextResponse } from 'next/server';
import { getAuthenticatedUser } from '@/lib/auth/current-user';
import { expenseCategoryCommandSchema } from '@/lib/validation/operating-expenses';
import { canManageExpenseCategories, manageExpenseCategory } from '@/modules/expenses/categories';

const reply = (body: unknown, status: number) => NextResponse.json(body, { status, headers: { 'Cache-Control': 'private, no-store' } });

export async function POST(request: Request) {
  const origin = request.headers.get('origin');
  if (origin && origin !== new URL(request.url).origin) return reply({ error: 'Cross-origin request rejected.' }, 403);
  const context = await getAuthenticatedUser();
  if (!context) return reply({ error: 'Please sign in again.' }, 401);
  if (!canManageExpenseCategories(context.user.role)) return reply({ error: 'Only owners and managers can change expense categories.' }, 403);
  if (request.headers.get('content-type')?.split(';')[0].trim().toLowerCase() !== 'application/json') return reply({ error: 'Expected a JSON request.' }, 415);
  const raw = await request.text();
  if (Buffer.byteLength(raw) > 4096) return reply({ error: 'Category request is too large.' }, 413);
  let body: unknown;
  try { body = JSON.parse(raw); } catch { body = null; }
  const input = expenseCategoryCommandSchema.safeParse(body);
  if (!input.success) return reply({ error: 'Check the category name and try again.' }, 400);
  try {
    return reply(await manageExpenseCategory(context.database, context.user, input.data), 200);
  } catch (error) {
    const code = error instanceof Error ? error.message : '';
    if (code === 'EXPENSE_CATEGORY_STALE') return reply({ error: 'Categories changed on another device. Reload and try again.' }, 409);
    if (code === 'EXPENSE_CATEGORY_EXISTS') return reply({ error: 'That category already exists. Restore it if it was removed.' }, 409);
    if (code === 'EXPENSE_CATEGORY_NOT_FOUND') return reply({ error: 'This category no longer exists. Reload and try again.' }, 404);
    if (code === 'EXPENSE_CATEGORY_LINKED') return reply({ error: 'Use the existing linked register for this expense instead.' }, 400);
    if (code === 'EXPENSE_CATEGORY_LIMIT') return reply({ error: 'This division has reached its category limit.' }, 409);
    return reply({ error: 'Could not confirm the category change. Check the list before retrying.' }, 500);
  }
}
