import { NextResponse } from 'next/server';
import { getAuthenticatedUser } from '@/lib/auth/current-user';
import { FinancialVoidError, voidFinancialRecord, voidFinancialRecordSchema } from '@/modules/accounting/record-void';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

function json(data: unknown, status: number) {
  return NextResponse.json(data, { status, headers: { 'Cache-Control': 'private, no-store' } });
}

export async function POST(request: Request) {
  const origin = request.headers.get('origin');
  if (origin && origin !== new URL(request.url).origin) return json({ error: 'Cross-origin request rejected.' }, 403);
  const context = await getAuthenticatedUser();
  if (!context) return json({ error: 'Please sign in again.' }, 401);
  if (request.headers.get('content-type')?.split(';')[0]?.trim().toLowerCase() !== 'application/json') return json({ error: 'Expected a JSON request.' }, 415);
  const raw = await request.text();
  if (Buffer.byteLength(raw) > 4096) return json({ error: 'Request is too large.' }, 413);
  let body: unknown;
  try { body = JSON.parse(raw); } catch { return json({ error: 'Invalid request.' }, 400); }
  const parsed = voidFinancialRecordSchema.safeParse(body);
  if (!parsed.success) return json({ error: 'Choose a valid record and provide a short reason.' }, 400);
  try { return json(await voidFinancialRecord(context.database, context.user, parsed.data), 200); }
  catch (error) {
    if (error instanceof FinancialVoidError) {
      if (error.code === 'FORBIDDEN') return json({ error: 'You cannot void this record.' }, 403);
      if (error.code === 'NOT_FOUND') return json({ error: 'Record not found.' }, 404);
      if (error.code === 'ALREADY_VOIDED') return json({ error: 'This record is already voided.' }, 409);
      if (error.code === 'COVERAGE_REVIEW') return json({ error: 'The payroll period needs review. Nothing was voided.' }, 409);
    }
    return json({ error: 'Could not confirm the void. Refresh to check the record before retrying.' }, 500);
  }
}
