import { NextResponse } from 'next/server';
import { getAuthenticatedUser } from '@/lib/auth/current-user';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET() {
  const context = await getAuthenticatedUser();
  if (!context) return NextResponse.json({ error: 'Please sign in again.' }, { status: 401 });
  try {
    const conflicts = await context.database.collection('sync_conflicts').find(
      { userId: context.user.id, status: { $in: ['conflict', 'rejected'] } },
      { projection: { _id: 0, operationId: 1, kind: 1, divisionId: 1, status: 1, message: 1, attempts: 1, createdAt: 1, updatedAt: 1 }, sort: { updatedAt: -1 }, limit: 100 }
    ).toArray();
    return NextResponse.json({ conflicts }, { headers: { 'Cache-Control': 'no-store' } });
  } catch {
    return NextResponse.json({ error: 'Synchronization conflicts are temporarily unavailable.' }, { status: 503 });
  }
}
