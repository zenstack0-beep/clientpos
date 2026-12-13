import { randomUUID } from 'node:crypto';
import { NextResponse } from 'next/server';
import { Decimal128 } from 'mongodb';
import { z } from 'zod';
import { money } from '@/lib/financial/decimal';
import { readSupplierStatement } from '@/modules/accounting/statement-reader';
import { getAuthenticatedUser } from '@/lib/auth/current-user';
import { hasPermission } from '@/lib/auth/permissions';
import { supplierQuerySchema, supplierSchema } from '@/lib/validation/supplier';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

function originAllowed(request: Request) {
  const origin = request.headers.get('origin');
  if (!origin) return true;
  try { return new URL(origin).host === new URL(request.url).host; } catch { return false; }
}

export async function GET(request: Request) {
  const context = await getAuthenticatedUser();
  if (!context) return NextResponse.json({ error: 'Please sign in again.' }, { status: 401 });
  if (!hasPermission(context.user.role, 'suppliers.manage')) return NextResponse.json({ error: 'You do not have permission to view suppliers.' }, { status: 403 });
  const statementId = new URL(request.url).searchParams.get('statement');
  if (statementId !== null) {
    if (!hasPermission(context.user.role, 'accounting.read')) return NextResponse.json({ error: 'You do not have permission to view statements.' }, { status: 403 });
    const id = z.string().uuid().safeParse(statementId);
    if (!id.success || !await context.database.collection('suppliers').findOne({ id: id.data }, { projection: { _id: 1 } })) {
      return NextResponse.json({ error: 'Supplier not found.' }, { status: 404 });
    }
    const result = await readSupplierStatement(context.database, id.data);
    return NextResponse.json({ due: result.currentPayable, rows: result.statement.rows }, { headers: { 'Cache-Control': 'no-store' } });
  }
  if (new URL(request.url).searchParams.get('export') === 'csv') {
    const canSeeBalance = hasPermission(context.user.role, 'accounting.read') || hasPermission(context.user.role, 'suppliers.payment');
    const [rows, balances] = await Promise.all([
      context.database.collection('suppliers').find({ active: { $ne: false } }, { projection: { _id: 0, id: 1, name: 1, phone: 1, email: 1 }, sort: { name: 1 } }).toArray(),
      canSeeBalance ? context.database.collection('supplier_balances').find({}, { projection: { _id: 0, supplierId: 1, balance: 1 } }).toArray() : Promise.resolve([])
    ]);
    const bySupplier = new Map(balances.map(row => [String(row.supplierId), money(String(row.balance ?? '0')).toFixed(2)]));
    const cell = (v: unknown) => {
      const value = String(v ?? '');
      return '"' + (/^[\s\uFEFF]*[=+@-]|^[\t\r\n]/.test(value) ? "'" + value : value).replace(/"/g, '""') + '"';
    };
    const lines = [['Name', 'Phone', 'Email', ...(canSeeBalance ? ['Balance'] : [])], ...rows.map(row =>
      [row.name, row.phone, row.email, ...(canSeeBalance ? [bySupplier.get(String(row.id)) || '0.00'] : [])])];
    return new NextResponse(lines.map(row => row.map(cell).join(',')).join('\r\n'), {
      headers: { 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': 'attachment; filename="suppliers.csv"', 'Cache-Control': 'no-store' }
    });
  }
  const query = supplierQuerySchema.safeParse(Object.fromEntries(new URL(request.url).searchParams.entries()));
  if (!query.success) return NextResponse.json({ error: 'Invalid supplier query.' }, { status: 400 });
  const filter: Record<string, unknown> = { active: true };
  if (query.data.search) filter.$or = ['name', 'companyName', 'phone', 'email'].map(key => ({ [key]: { $regex: query.data.search!.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), $options: 'i' } }));
  const suppliers = await context.database.collection('suppliers').find(filter, { projection: { _id: 0 }, sort: { name: 1 }, limit: 500 }).toArray();
  return NextResponse.json({ suppliers }, { headers: { 'Cache-Control': 'no-store' } });
}

export async function POST(request: Request) {
  if (!originAllowed(request)) return NextResponse.json({ error: 'Cross-origin request rejected.' }, { status: 403 });
  const context = await getAuthenticatedUser();
  if (!context) return NextResponse.json({ error: 'Please sign in again.' }, { status: 401 });
  if (!hasPermission(context.user.role, 'suppliers.manage')) return NextResponse.json({ error: 'You do not have permission to manage suppliers.' }, { status: 403 });
  const raw = await request.text();
  if (Buffer.byteLength(raw) > 16_384) return NextResponse.json({ error: 'Supplier request is too large.' }, { status: 413 });
  let body: unknown = null;
  try { body = JSON.parse(raw); } catch { /* schema response below */ }
  const parsed = supplierSchema.safeParse(body);
  if (!parsed.success) return NextResponse.json({ error: 'Check the supplier details and try again.' }, { status: 400 });
  const now = new Date(), id = randomUUID();
  const supplier = { id, ...parsed.data, normalizedName: parsed.data.name.toLowerCase(), active: true, createdBy: context.user.id, createdAt: now, updatedAt: now };
  try { await context.database.collection('suppliers').insertOne(supplier); }
  catch (error) {
    if ((error as { code?: number }).code === 11000) return NextResponse.json({ error: 'A supplier with this name already exists.' }, { status: 409 });
    throw error;
  }
  return NextResponse.json({ supplier }, { status: 201, headers: { 'Cache-Control': 'no-store' } });
}

const supplierUpdateSchema = z.union([
  z.object({ id: z.string().uuid(), details: supplierSchema }).strict(),
  z.object({ id: z.string().uuid(), archive: z.literal(true) }).strict()
]);

export async function PATCH(request: Request) {
  if (!originAllowed(request)) return NextResponse.json({ error: 'Cross-origin request rejected.' }, { status: 403 });
  const context = await getAuthenticatedUser();
  if (!context) return NextResponse.json({ error: 'Please sign in again.' }, { status: 401 });
  if (!hasPermission(context.user.role, 'suppliers.manage')) return NextResponse.json({ error: 'You do not have permission to manage suppliers.' }, { status: 403 });
  const raw = await request.text();
  if (Buffer.byteLength(raw) > 16_384) return NextResponse.json({ error: 'Supplier request is too large.' }, { status: 413 });
  let body: unknown = null;
  try { body = JSON.parse(raw); } catch { /* schema response below */ }
  const parsed = supplierUpdateSchema.safeParse(body);
  if (!parsed.success) return NextResponse.json({ error: 'Check the supplier details and try again.' }, { status: 400 });
  const input = parsed.data, db = context.database;
  const session = db.client.startSession();
  try {
    return await session.withTransaction(async () => {
      if ('archive' in input) {
        const zero = Decimal128.fromString('0.00');
        const balances = db.collection('supplier_balances');
        const balance = await balances.findOne({ supplierId: input.id, $or: [{ balance: { $gt: zero } }, { advance: { $gt: zero } }] }, { session, projection: { _id: 1 } });
        if (balance) return NextResponse.json({ error: 'Settle the open payable or advance before archiving this supplier.' }, { status: 409 });
        // Share a write boundary with receiving/payments so a concurrent payable cannot be hidden.
        if (!await db.collection('suppliers').findOne({ id: input.id, active: { $ne: false } }, { session, projection: { _id: 1 } })) {
          return NextResponse.json({ error: 'Supplier not found or already archived.' }, { status: 404 });
        }
        await balances.updateOne({ supplierId: input.id }, { $set: { archiveCheckedAt: new Date() },
          $setOnInsert: { supplierId: input.id, balance: zero, advance: zero, createdAt: new Date() } }, { session, upsert: true });
      }
      const now = new Date();
      const values = 'archive' in input ? { active: false, archivedAt: now, archivedBy: context.user.id }
        : { ...input.details, normalizedName: input.details.name.toLowerCase() };
      const updated = await db.collection('suppliers').updateOne({ id: input.id, active: { $ne: false } }, { $set: { ...values, updatedAt: now } }, { session });
      if (!updated.matchedCount) return NextResponse.json({ error: 'Supplier not found or already archived.' }, { status: 404 });
      return NextResponse.json({ ok: true }, { headers: { 'Cache-Control': 'no-store' } });
    });
  } catch (error) {
    if ((error as { code?: number }).code === 11000) return NextResponse.json({ error: 'A supplier with this name already exists.' }, { status: 409 });
    throw error;
  } finally { await session.endSession(); }
}
