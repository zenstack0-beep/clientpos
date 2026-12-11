import { NextResponse } from 'next/server';
import { getAuthenticatedUser } from '@/lib/auth/current-user';
import { requestCashSessionDeviceId } from '@/lib/security/cash-session-device';
import { authorizeSyncDevice } from '@/modules/synchronization/devices';
import { canIssueServiceInvoice, issueServiceInvoice, serviceInvoiceData, serviceInvoiceSchema, ServiceInvoiceConflict } from '@/modules/service/invoices';

export const runtime = 'nodejs';
const headers = { 'Cache-Control': 'no-store' };
const respond = (body: object, status = 200) => NextResponse.json(body, { status, headers });
const fail = (error: string, status: number) => respond({ error }, status);
type Route = { params: Promise<{ jobId: string }> };
const errors: Record<string, string> = {
  CUSTOMER_CREDIT_LIMIT: 'This balance would exceed the customer credit limit. Record a received payment or review the limit in Customers.',
  CUSTOMER_UNAVAILABLE: 'This customer is inactive or unavailable.',
  SALE_TOTAL_INVALID: 'Enter at least one charge greater than zero.',
  INVALID_DISCOUNT: 'Discount cannot exceed the subtotal.',
  DISCOUNT_LIMIT_EXCEEDED: 'The discount exceeds the workspace limit.',
  PAYMENT_EXCEEDS_TOTAL: 'Amount received cannot exceed the invoice total.',
  CASH_SESSION_REQUIRED: 'Open an Aquarium Service cash session first.',
  CASH_SESSION_UNAVAILABLE: 'Use your own open Aquarium Service drawer on the browser that opened it.',
  CASH_SESSION_DEVICE_MISMATCH: 'That cash drawer is assigned to another browser.',
  LOCATION_UNAVAILABLE: 'The Aquarium Service inventory location is unavailable.',
  DIVISION_UNAVAILABLE: 'The Aquarium Service division is unavailable.'
};
export async function GET(_request: Request, { params }: Route) {
  const context = await getAuthenticatedUser();
  if (!context) return fail('Please sign in again.', 401);
  if (!canIssueServiceInvoice(context.user.role)) return fail('You cannot issue service invoices.', 403);
  try {
    const { jobId } = await params;
    const { job, invoice, recorded } = await serviceInvoiceData(context.database, jobId);
    const drawer = invoice ? null : await context.database.collection<{ id: string }>('cash_sessions')
      .findOne({ cashierUserId: context.user.id, divisionId: 'aquarium-service', status: 'open' }, { projection: { id: 1 } });
    return respond({ jobNumber: job.jobNumber, invoice, recorded, cashSessionId: drawer?.id });
  } catch (error) {
    return error instanceof ServiceInvoiceConflict ? fail(error.message, 409) : fail('Billing could not be loaded. Please try again.', 503);
  }
}

export async function POST(request: Request, { params }: Route) {
  const origin = request.headers.get('origin');
  if (origin && origin !== new URL(request.url).origin) return fail('Cross-origin request rejected.', 403);
  const context = await getAuthenticatedUser();
  if (!context) return fail('Please sign in again.', 401);
  if (!canIssueServiceInvoice(context.user.role)) return fail('You cannot issue service invoices.', 403);
  const raw = await request.text();
  if (Buffer.byteLength(raw) > 32_000) return fail('Invoice is too large.', 413);
  let body: unknown;
  try { body = JSON.parse(raw); } catch { return fail('Check the invoice details.', 400); }
  const parsed = serviceInvoiceSchema.safeParse(body);
  if (!parsed.success) return fail('Check all rates, labor charges and payment details.', 400);
  const { database, user } = context;
  const deviceId = parsed.data.payment?.method === 'cash' ? requestCashSessionDeviceId(request) : null;
  if (parsed.data.payment?.method === 'cash' && (!deviceId || !await authorizeSyncDevice(database, user.id, deviceId))) return fail('Register this browser for cash drawer access first.', 403);
  const { jobId } = await params;
  const session = database.client.startSession();
  try {
    const result = await session.withTransaction(() => issueServiceInvoice(database, session, { ...user, deviceId: deviceId || undefined }, jobId, parsed.data));
    return respond(result, result.existing ? 200 : 201);
  } catch (error) {
    if (error instanceof ServiceInvoiceConflict) return fail(error.message, 409);
    const message = errors[error instanceof Error ? error.message : ''];
    return message ? fail(message, 409) : fail('Invoice not confirmed. Reopen billing to check before trying again.', 503);
  } finally { await session.endSession(); }
}
