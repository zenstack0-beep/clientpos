import { NextResponse } from 'next/server';
import { getAuthenticatedUser } from '@/lib/auth/current-user';
import { hasPermission } from '@/lib/auth/permissions';
import { customerPhonePattern, normalizeCustomerPhone } from '@/lib/shop/customer-phone';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST(request: Request) {
  const origin = request.headers.get('origin');
  if (origin && origin !== new URL(request.url).origin) return NextResponse.json({ error: 'Cross-origin request rejected.' }, { status: 403 });
  const context = await getAuthenticatedUser();
  if (!context) return NextResponse.json({ error: 'Please sign in again.' }, { status: 401 });
  if (!hasPermission(context.user.role, 'sales.create') || !hasPermission(context.user.role, 'customers.read')) {
    return NextResponse.json({ error: 'You do not have permission to view customers.' }, { status: 403 });
  }
  const raw = await request.text();
  if (Buffer.byteLength(raw) > 256) return NextResponse.json({ error: 'Invalid customer query.' }, { status: 400 });
  let phone: unknown;
  try { phone = JSON.parse(raw)?.phone; } catch { /* invalid request */ }
  const digits = typeof phone === 'string' && phone.length <= 40 ? normalizeCustomerPhone(phone) : '';
  if (digits.length < 7) return NextResponse.json({ error: 'Invalid customer query.' }, { status: 400 });

  const { database } = context;
  const customers = await database.collection('customers').find(
    { active: true, phone: { $regex: customerPhonePattern(digits) } },
    { projection: { _id: 0, id: 1, name: 1, phone: 1, companyName: 1, type: 1, creditLimit: 1 }, limit: 2 }
  ).toArray();
  // Never choose between multiple active customer records based on sort order.
  if (customers.length > 1) return NextResponse.json({ error: 'This customer is unavailable.' }, { status: 409 });
  const customer = customers[0];
  const headers = { 'Cache-Control': 'no-store' };
  if (!customer) return NextResponse.json({ customer: null }, { headers });
  const balance = await database.collection('customer_balances').findOne(
    { customerId: customer.id }, { projection: { _id: 0, advance: 1 } }
  );
  return NextResponse.json({
    customer: {
      id: String(customer.id), name: String(customer.name), phone: String(customer.phone || ''),
      companyName: String(customer.companyName || ''), type: String(customer.type),
      creditLimit: String(customer.creditLimit || '0.00'), advance: String(balance?.advance || '0.00')
    }
  }, { headers });
}
