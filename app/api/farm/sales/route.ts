import { NextResponse } from 'next/server';
import { getAuthenticatedUser } from '@/lib/auth/current-user';
import { farmSaleSchema } from '@/lib/validation/farm-sale';
import { canPostFarmSale, FarmSaleError, recordFarmSale } from '@/modules/farm/sales';

export const runtime = 'nodejs';
const reply = (body: unknown, status: number) => NextResponse.json(body, { status, headers: { 'Cache-Control': 'private, no-store' } });

export async function POST(request: Request) {
  const origin = request.headers.get('origin');
  if (origin && origin !== new URL(request.url).origin) return reply({ error: 'Cross-origin request rejected.' }, 403);
  const context = await getAuthenticatedUser();
  if (!context) return reply({ error: 'Please sign in again.' }, 401);
  if (!canPostFarmSale(context.user.role)) return reply({ error: 'Only owners and managers can record Farm sales.' }, 403);
  if (request.headers.get('content-type')?.split(';')[0].trim().toLowerCase() !== 'application/json') return reply({ error: 'Expected a JSON request.' }, 415);
  const raw = await request.text();
  if (Buffer.byteLength(raw) > 16_384) return reply({ error: 'Farm sale is too large.' }, 413);
  let draft: unknown = null;
  try { draft = JSON.parse(raw); } catch { /* Rejected by validation below. */ }
  const parsed = farmSaleSchema.safeParse(draft);
  if (!parsed.success) return reply({ error: parsed.error.issues[0]?.message || 'Check the Farm sale details.' }, 400);

  const session = context.database.client.startSession();
  try {
    const actor = { id: context.user.id, role: context.user.role };
    const result = await session.withTransaction(() => recordFarmSale(context.database, session, actor, parsed.data));
    return reply(result, result.duplicate ? 200 : 201);
  } catch (error) {
    if (error instanceof FarmSaleError) return reply({ error: error.message }, error.status);
    // A write race or ambiguous commit must be retried under the same sale ID until confirmed.
    return reply({ error: 'Could not confirm this sale. Retry the same sale to avoid recording it twice.' }, 503);
  } finally { await session.endSession(); }
}
