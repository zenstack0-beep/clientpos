import { NextResponse } from 'next/server';
import { getAuthenticatedUser } from '@/lib/auth/current-user';
import { hasPermission } from '@/lib/auth/permissions';
import { createProductCsvStream, type ProductCsvRow } from '@/lib/catalog/product-csv';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(request: Request) {
  const context = await getAuthenticatedUser();
  if (!context) return NextResponse.json({ error: 'Please sign in again.' }, { status: 401 });
  if (!hasPermission(context.user.role, 'products.read')) {
    return NextResponse.json({ error: 'You do not have permission to view products.' }, { status: 403 });
  }

  const canReadAccounting = hasPermission(context.user.role, 'accounting.read');
  const canManageProducts = hasPermission(context.user.role, 'products.manage');
  const filter = canManageProducts ? {} : { active: true };
  const config = await context.database.collection<{ _id: string; units?: Array<{ id: string; name: string }> }>('catalog_config')
    .findOne({ _id: 'main' }, { projection: { units: 1 } });
  const unitNames = new Map((config?.units || []).map(unit => [unit.id, unit.name]));
  const cursor = context.database.collection<Record<string, unknown>>('products').find(filter, {
    projection: {
      _id: 0, id: 1, name: 1, sku: 1, barcode: 1, brand: 1, category: 1, type: 1, unitId: 1,
      retailPrice: 1, minimumStock: 1, trackStock: 1, active: 1,
      ...(canReadAccounting ? { wholesalePrice: 1, cost: 1 } : {})
    },
    batchSize: 100,
    signal: request.signal
  }).sort({ _id: 1 });

  const toCsvRow = (product: Record<string, unknown>): ProductCsvRow => ({
    id: String(product.id ?? ''), name: String(product.name ?? ''), sku: String(product.sku ?? ''),
    barcode: String(product.barcode ?? ''), brand: String(product.brand ?? ''), category: String(product.category ?? ''),
    type: String(product.type ?? ''), unit: unitNames.get(String(product.unitId ?? '')) || String(product.unitId ?? ''),
    retailPrice: String(product.retailPrice ?? ''), minimumStock: String(product.minimumStock ?? ''),
    trackStock: product.trackStock !== false, active: product.active !== false,
    ...(canReadAccounting ? {
      wholesalePrice: product.wholesalePrice == null ? undefined : String(product.wholesalePrice),
      cost: product.cost == null ? undefined : String(product.cost)
    } : {})
  });
  const body = createProductCsvStream(cursor, toCsvRow, canReadAccounting, request.signal);
  const date = new Date().toISOString().slice(0, 10);
  return new Response(body, {
    headers: {
      'Content-Type': 'text/csv; charset=utf-8',
      'Content-Disposition': `attachment; filename="blue-water-products-${date}.csv"`,
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff'
    }
  });
}
