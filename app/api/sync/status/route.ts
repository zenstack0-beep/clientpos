import { NextResponse } from 'next/server';
import { getAuthenticatedUser } from '@/lib/auth/current-user';
import { parseSyncReader, getSyncReadPlan } from '@/modules/synchronization/read';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET() {
  const context = await getAuthenticatedUser();
  if (!context) return NextResponse.json({ error: 'Please sign in again.' }, { status: 401 });
  try {
    const [acceptedOperations, openConflicts, latestReceipt, readPlan] = await Promise.all([
      context.database.collection('sync_operations').countDocuments({ userId: context.user.id }),
      context.database.collection('sync_conflicts').countDocuments({ userId: context.user.id, status: { $in: ['conflict', 'rejected'] } }),
      context.database.collection('sync_operations').findOne({ userId: context.user.id }, { projection: { _id: 0, createdAt: 1 }, sort: { createdAt: -1 } }),
      getSyncReadPlan(context.database, parseSyncReader(context.user))
    ]);
    return NextResponse.json({ acceptedOperations, openConflicts, lastAcknowledgedAt: latestReceipt?.createdAt || null, readableCollections: readPlan.map(policy => policy.collection) }, { headers: { 'Cache-Control': 'no-store' } });
  } catch {
    return NextResponse.json({ error: 'Synchronization status is temporarily unavailable.' }, { status: 503 });
  }
}
