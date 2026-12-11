import { NextResponse } from 'next/server';
import { getAuthenticatedUser } from '@/lib/auth/current-user';
import { loadOverviewSummary } from '@/modules/dashboard/overview';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(request: Request) {
  const context = await getAuthenticatedUser();
  if (!context) return NextResponse.json({ error: 'Please sign in again.' }, { status: 401 });
  const params = new URL(request.url).searchParams;
  try {
    const summary = await loadOverviewSummary(context.database, context.user, {
      from: params.get('from'), to: params.get('to'), divisionId: params.get('divisionId'), locationId: params.get('locationId')
    });
    return NextResponse.json(summary, { headers: { 'Cache-Control': 'private, no-store' } });
  } catch (error) {
    const code = error instanceof Error ? error.message : '';
    if (code === 'OVERVIEW_DATE_RANGE_INVALID') return NextResponse.json({ error: 'Choose a valid date range of up to 366 days.' }, { status: 400 });
    if (code === 'OVERVIEW_DIVISION_FORBIDDEN' || code === 'OVERVIEW_LOCATION_FORBIDDEN') return NextResponse.json({ error: 'That dashboard filter is not available to your role.' }, { status: 403 });
    return NextResponse.json({ error: 'The overview data is temporarily unavailable.' }, { status: 503, headers: { 'Cache-Control': 'no-store' } });
  }
}
