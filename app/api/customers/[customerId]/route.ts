import { Decimal128 } from 'mongodb';
import { NextResponse } from 'next/server';
import { z } from 'zod';
import { getAuthenticatedUser } from '@/lib/auth/current-user';
import { canManageCustomerAccounts, customerMutationSchema } from '@/lib/validation/customer';

export const runtime = 'nodejs';

const failure = (error: string, status: number) => NextResponse.json({ error }, { status });

export async function PATCH(request: Request, { params }: { params: Promise<{ customerId: string }> }) {
  const origin = request.headers.get('origin');
  if (origin && origin !== new URL(request.url).origin) return failure('Cross-origin request rejected.', 403);

  const context = await getAuthenticatedUser();
  if (!context) return failure('Please sign in again.', 401);
  if (!canManageCustomerAccounts(context.user.role)) return failure('Only an owner or manager can change an existing customer account.', 403);

  const { customerId } = await params;
  if (!z.string().uuid().safeParse(customerId).success) return failure('Customer not found.', 404);
  const raw = await request.text();
  if (Buffer.byteLength(raw) > 16_384) return failure('Customer request is too large.', 413);
  let body: unknown = null;
  try { body = JSON.parse(raw); } catch { /* rejected by schema */ }
  const parsed = customerMutationSchema.safeParse(body);
  if (!parsed.success) return failure('Check the customer details and try again.', 400);

  const command = parsed.data;
  const collection = context.database.collection('customers');
  const revision = command.revision === 0 ? { $or: [{ revision: 0 }, { revision: { $exists: false } }] } : { revision: command.revision };
  const changes = command.action === 'edit' ? {
    ...command.customer, normalizedName: command.customer.name.toLowerCase(), email: command.customer.email.toLowerCase(),
    creditLimit: Decimal128.fromString(command.customer.creditLimit)
  } : { active: command.action === 'restore' };
  const result = await collection.updateOne({ id: customerId, ...revision }, {
    $set: { ...changes, updatedBy: context.user.id, updatedAt: new Date() },
    $inc: { revision: 1 }
  });

  if (result.matchedCount !== 1) {
    if (!await collection.findOne({ id: customerId }, { projection: { _id: 1 } })) return failure('Customer not found.', 404);
    return failure('This customer was updated elsewhere. Refresh the page and try again.', 409);
  }
  return NextResponse.json({ id: customerId, revision: command.revision + 1 }, { headers: { 'Cache-Control': 'no-store' } });
}
