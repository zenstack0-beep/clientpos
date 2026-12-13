import { NextResponse } from 'next/server';
import { getAuthenticatedUser } from '@/lib/auth/current-user';
import { hasPermission } from '@/lib/auth/permissions';
import { staffCommandSchema } from '@/lib/validation/staff';
import { persistStaffCommand, StaffRecordError } from '@/modules/staff/records';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const headers = { 'Cache-Control': 'private, no-store' };
const errors = {
  UNKNOWN_EMPLOYEE: 'Select an existing employee.',
  REQUEST_CONFLICT: 'This request conflicts with a record already saved. Refresh before trying again.',
  DIVISION_UNAVAILABLE: 'That division is no longer available.',
  INVALID_PAY_BASIS: 'That employee’s division does not use this pay basis.',
  CONTRIBUTIONS_NOT_ALLOWED: 'This payroll form accepts EPF and ETF amounts for Aquarium Shop records only.',
  EPF_ABOVE_GROSS: 'Employee EPF cannot exceed the gross salary.',
  SALARY_PERIOD_CONFLICT: 'This salary would overlap with a salary already recorded for that employee.',
  LEGACY_SALARY_REVIEW: 'Check the older salary record for this employee before saving. Its pay period was not recorded.'
};

function originAllowed(request: Request) {
  const origin = request.headers.get('origin');
  if (!origin) return true;
  try { return new URL(origin).origin === new URL(request.url).origin; } catch { return false; }
}

export async function POST(request: Request) {
  if (!originAllowed(request)) return NextResponse.json({ error: 'Cross-origin request rejected.' }, { status: 403, headers });
  const context = await getAuthenticatedUser();
  if (!context) return NextResponse.json({ error: 'Please sign in again.' }, { status: 401, headers });
  if (!hasPermission(context.user.role, 'accounting.post')) {
    return NextResponse.json({ error: 'You do not have permission to record staff or salaries.' }, { status: 403, headers });
  }

  let data: unknown;
  try {
    const raw = await request.text();
    if (Buffer.byteLength(raw) > 8192) return NextResponse.json({ error: 'Staff request is too large.' }, { status: 413, headers });
    data = JSON.parse(raw);
  } catch {
    return NextResponse.json({ error: 'Check the staff record and try again.' }, { status: 400, headers });
  }
  const command = staffCommandSchema.safeParse(data);
  if (!command.success) return NextResponse.json({ error: 'Check the employee, pay basis, dates and entered amounts.' }, { status: 400, headers });

  try {
    const result = await persistStaffCommand(context.database, context.user.id, command.data);
    return NextResponse.json(result, { status: result.replayed ? 200 : 201, headers });
  } catch (error) {
    if (error instanceof StaffRecordError) return NextResponse.json({ error: errors[error.code] }, { status: 409, headers });
    return NextResponse.json({ error: 'Could not confirm the record was saved. Retry without changing the form to avoid recording it twice.' }, { status: 500, headers });
  }
}
