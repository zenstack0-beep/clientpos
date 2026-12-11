import { NextResponse } from 'next/server';
import { z } from 'zod';
import { getAuthenticatedUser } from '@/lib/auth/current-user';
import { hasPermission } from '@/lib/auth/permissions';
import { ensureCashSessionIndexes, recordCashSessionMigration, seedCashRegisters } from '@/migrations/0014-cash-sessions';
import { applyCashOverageAccountMigration } from '@/migrations/0015-cash-overage-account';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const actionSchema = z.discriminatedUnion('action', [
  z.object({ action: z.literal('create'), name: z.string().trim().min(2).max(60), divisionId: z.string().trim().min(1).max(64) }).strict(),
  z.object({ action: z.literal('set_active'), registerId: z.string().trim().min(1).max(64), active: z.boolean() }).strict(),
  z.object({ action: z.literal('seed_defaults') }).strict()
]);

type RegisterRow = { id: string; name: string; divisionId: string; locationId: string; active: boolean; createdAt: Date; updatedAt: Date; createdByUserId?: string; updatedByUserId?: string };

const normalizeName = (value: string) => value.trim().replace(/\s+/g, ' ').toLowerCase();

function originAllowed(request: Request) {
  const origin = request.headers.get('origin');
  if (!origin) return true;
  try { return new URL(origin).host === new URL(request.url).host; } catch { return false; }
}

export async function POST(request: Request) {
  if (!originAllowed(request)) return NextResponse.json({ error: 'Cross-origin request rejected.' }, { status: 403 });
  const context = await getAuthenticatedUser();
  if (!context) return NextResponse.json({ error: 'Please sign in again.' }, { status: 401 });
  if (!hasPermission(context.user.role, 'settings.manage')) return NextResponse.json({ error: 'Only the owner can create or change cash counters.' }, { status: 403 });
  const raw = await request.text();
  if (Buffer.byteLength(raw) > 2_048) return NextResponse.json({ error: 'Cash counter request is too large.' }, { status: 413 });
  let body: unknown = null;
  try { body = JSON.parse(raw); } catch { /* schema below returns a safe validation message */ }
  const parsed = actionSchema.safeParse(body);
  if (!parsed.success) return NextResponse.json({ error: 'Check the counter name and division, then try again.' }, { status: 400 });

  const database = context.database;
  const transaction = database.client.startSession();
  try {
    await ensureCashSessionIndexes(database);
    let result: unknown;
    await transaction.withTransaction(async () => {
      const now = new Date();
      const registers = database.collection<RegisterRow>('cash_registers');
      if (parsed.data.action === 'seed_defaults') {
        await seedCashRegisters(database, transaction, now);
        await recordCashSessionMigration(database, transaction, now);
        await applyCashOverageAccountMigration(database, transaction, now);
        result = { seeded: true };
      } else if (parsed.data.action === 'create') {
        const { divisionId } = parsed.data;
        const name = parsed.data.name.trim().replace(/\s+/g, ' ');
        const division = await database.collection('divisions').findOne({ id: divisionId, active: true }, { session: transaction, projection: { _id: 0, id: 1 } });
        if (!division) throw new Error('COUNTER_DIVISION_UNAVAILABLE');
        const location = await database.collection('inventory_locations').findOne({ id: divisionId, active: true, divisionIds: divisionId }, { session: transaction, projection: { _id: 0, id: 1 } });
        if (!location) throw new Error('COUNTER_LOCATION_UNAVAILABLE');
        const existing = await registers.find({ divisionId }, { session: transaction, projection: { _id: 0, id: 1, name: 1 } }).toArray();
        if (existing.some(row => normalizeName(row.name) === normalizeName(name))) throw new Error('COUNTER_NAME_EXISTS');
        const pattern = new RegExp(`^${divisionId.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}-counter-(\\d+)$`);
        const nextNumber = existing.reduce((highest, row) => { const match = pattern.exec(row.id); return match ? Math.max(highest, Number(match[1])) : highest; }, 0) + 1;
        const id = `${divisionId}-counter-${nextNumber}`;
        try { await registers.insertOne({ id, name, divisionId, locationId: location.id as string, active: true, createdAt: now, updatedAt: now, createdByUserId: context.user.id }, { session: transaction }); }
        catch (error) { if ((error as { code?: number }).code === 11000) throw new Error('COUNTER_ID_CONFLICT'); throw error; }
        result = { id, name, divisionId };
      } else {
        const { registerId, active } = parsed.data;
        if (!active && await database.collection('cash_sessions').findOne({ registerId, status: 'open' }, { session: transaction, projection: { _id: 0, id: 1 } })) throw new Error('COUNTER_HAS_OPEN_SESSION');
        const updated = await registers.updateOne({ id: registerId }, { $set: { active, updatedAt: now, updatedByUserId: context.user.id } }, { session: transaction });
        if (updated.matchedCount !== 1) throw new Error('COUNTER_NOT_FOUND');
        result = { id: registerId, active };
      }
    });
    return NextResponse.json({ result }, { headers: { 'Cache-Control': 'no-store' } });
  } catch (error) {
    const code = error instanceof Error ? error.message : '';
    const errors: Record<string, { message: string; status: number }> = {
      COUNTER_DIVISION_UNAVAILABLE: { message: 'Choose an active division.', status: 400 },
      COUNTER_LOCATION_UNAVAILABLE: { message: 'This division has no active stock location yet, so a counter cannot be linked to it.', status: 409 },
      COUNTER_NAME_EXISTS: { message: 'A counter with this name already exists in that division.', status: 409 },
      COUNTER_ID_CONFLICT: { message: 'Another counter was created at the same moment. Try again.', status: 409 },
      COUNTER_HAS_OPEN_SESSION: { message: 'This counter has an open cashier session. Close it before switching the counter off.', status: 409 },
      COUNTER_NOT_FOUND: { message: 'That counter no longer exists.', status: 404 }
    };
    if (errors[code]) return NextResponse.json({ error: errors[code].message }, { status: errors[code].status });
    return NextResponse.json({ error: 'Cash counters could not be saved.' }, { status: 500 });
  } finally { await transaction.endSession(); }
}