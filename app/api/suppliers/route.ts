import { randomUUID } from 'node:crypto';
import { NextResponse } from 'next/server';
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
