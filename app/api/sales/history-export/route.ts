import { NextResponse } from 'next/server';
import { getAuthenticatedUser } from '@/lib/auth/current-user';
import { csvText, historyProjection, historySort, hydrateSalesHistory, salesHistorySelection, typedSalesHistoryPipeline, typedSalesHistoryRows } from '@/modules/shop/sales-history';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(request: Request) {
  const context = await getAuthenticatedUser();
  if (!context) return NextResponse.json({ error: 'Please sign in again.' }, { status: 401 });
  const query = new URL(request.url).searchParams;
  const service = query.get('scope') === 'service';
  const scope = salesHistorySelection(context.user, service ? 'aquarium-service' : 'aquarium-shop', Object.fromEntries(query));
  if (!scope) return NextResponse.json({ error: 'You do not have permission to export these invoices.' }, { status: 403 });
  if (scope.invalidRange) return NextResponse.json({ error: 'Enter both dates, in order, within a 366-day range.' }, { status: 400 });
  const limit = 5_000;
  const sales = scope.params.saleType
    ? await typedSalesHistoryRows(context.database, typedSalesHistoryPipeline(scope.filter, scope.params.saleType), 0, limit + 1)
    : await context.database.collection('sales').find(scope.filter, { projection: historyProjection, sort: historySort, limit: limit + 1 }).toArray();
  if (sales.length > limit) return NextResponse.json({ error: 'Narrow your filters before exporting more than 5,000 invoices.' }, { status: 413 });
  const rows = await hydrateSalesHistory(context.database, context.user, sales);
  const body = [
    ['Invoice', 'Date', 'Customer', 'Cashier', 'Total (LKR)', 'Paid (LKR)', 'Balance (LKR)', 'Status'],
    ...rows.map(row => [row.invoiceNumber, row.date, row.customerName, row.cashier, row.total, row.paid, row.balance, row.status + (row.returned ? ' · returns' : '')])
  ].map(cols => cols.map(csvText).join(',')).join('\r\n');
  return new Response(body, { headers: {
    'Content-Type': 'text/csv; charset=utf-8', 'Cache-Control': 'private, no-store',
    'Content-Disposition': `attachment; filename="${service ? 'service-invoices' : 'sales-and-returns'}.csv"`, 'X-Content-Type-Options': 'nosniff'
  } });
}
