import { randomUUID } from 'node:crypto';
import { Decimal128 } from 'mongodb';
import { NextResponse } from 'next/server';
import { getAuthenticatedUser } from '@/lib/auth/current-user';
import { hasPermission } from '@/lib/auth/permissions';
import { customerQuerySchema, customerSchema } from '@/lib/validation/customer';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const escapeRegex = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const publicCustomer = (customer: Record<string, unknown>) => ({ ...customer, creditLimit: String(customer.creditLimit) });

export async function GET(request: Request) {
  const context = await getAuthenticatedUser();
  if (!context) return NextResponse.json({ error: 'Please sign in again.' }, { status: 401 });
  if (!hasPermission(context.user.role, 'customers.read')) return NextResponse.json({ error: 'You do not have permission to view customers.' }, { status: 403 });
  const query = customerQuerySchema.safeParse(Object.fromEntries(new URL(request.url).searchParams.entries()));
  if (!query.success) return NextResponse.json({ error: 'Invalid customer query.' }, { status: 400 });
  const filter = query.data.search ? { $or: ['name','phone','email'].map(key => ({ [key]: { $regex: escapeRegex(query.data.search!), $options: 'i' } })) } : {};
  const rows = await context.database.collection('customers').find(filter, { projection: { _id: 0 }, sort: { name: 1 }, limit: 200 }).toArray();
  return NextResponse.json({ customers: rows.map(row => publicCustomer(row as Record<string, unknown>)) }, { headers: { 'Cache-Control': 'no-store' } });
}

export async function POST(request: Request) {
  const context = await getAuthenticatedUser();
  if (!context) return NextResponse.json({ error: 'Please sign in again.' }, { status: 401 });
  if (!hasPermission(context.user.role, 'customers.manage')) return NextResponse.json({ error: 'You do not have permission to manage customers.' }, { status: 403 });
  const raw = await request.text();
  if (Buffer.byteLength(raw) > 16_384) return NextResponse.json({ error: 'Customer request is too large.' }, { status: 413 });
  let body: unknown = null;
  try { body = JSON.parse(raw); } catch { /* handled by schema validation */ }
  const parsed = customerSchema.safeParse(body);
  if (!parsed.success) return NextResponse.json({ error: 'Check the customer details and try again.' }, { status: 400 });
  const now = new Date(), id = randomUUID();
  const customer = {
    id, name: parsed.data.name, normalizedName: parsed.data.name.toLowerCase(), phone: parsed.data.phone,
    email: parsed.data.email.toLowerCase(), address: parsed.data.address, type: parsed.data.type,
    creditLimit: Decimal128.fromString(parsed.data.creditLimit), active: true, revision: 1,
    createdBy: context.user.id, createdAt: now, updatedAt: now
  };
  await context.database.collection('customers').insertOne(customer);
  return NextResponse.json({ customer: publicCustomer(customer as unknown as Record<string, unknown>) }, { status: 201, headers: { 'Cache-Control': 'no-store' } });
}
