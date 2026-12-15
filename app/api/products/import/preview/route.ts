import { NextResponse } from 'next/server';
import { getAuthenticatedUser } from '@/lib/auth/current-user';
import { hasPermission } from '@/lib/auth/permissions';
import { productImportPreviewSchema } from '@/lib/validation/product-import';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
const noStore = { 'Cache-Control': 'no-store' };

function originAllowed(request: Request) {
  const origin = request.headers.get('origin');
  if (!origin) return true;
  try { return new URL(origin).host === new URL(request.url).host; } catch { return false; }
}

export async function POST(request: Request) {
  if (!originAllowed(request)) return NextResponse.json({ error: 'Cross-origin request rejected.' }, { status: 403, headers: noStore });
  const context = await getAuthenticatedUser();
  if (!context) return NextResponse.json({ error: 'Please sign in again.' }, { status: 401, headers: noStore });
  if (!hasPermission(context.user.role, 'products.manage')) return NextResponse.json({ error: 'You do not have permission to import products.' }, { status: 403, headers: noStore });
  const raw = await request.text();
  if (Buffer.byteLength(raw) > 40_000) return NextResponse.json({ error: 'Preview request is too large.' }, { status: 413, headers: noStore });
  let body: unknown = null;
  try { body = JSON.parse(raw); } catch { /* handled by schema validation */ }
  const parsed = productImportPreviewSchema.safeParse(body);
  if (!parsed.success) return NextResponse.json({ error: 'The product-code preview is invalid.' }, { status: 400, headers: noStore });

  const skus = [...new Set(parsed.data.rows.map(row => row.sku.toLowerCase()).filter(Boolean))];
  const barcodes = [...new Set(parsed.data.rows.map(row => row.barcode).filter(Boolean))];
  const clauses: Record<string, unknown>[] = [{ skuNormalized: { $in: skus } }];
  if (barcodes.length) clauses.push({ barcode: { $in: barcodes } });
  const matches = await context.database.collection<{ skuNormalized?: string; barcode?: string }>('products')
    .find({ $or: clauses }, { projection: { _id: 0, skuNormalized: 1, barcode: 1 }, limit: 201 }).toArray();
  const existingSkus = new Set(matches.map(row => row.skuNormalized).filter((value): value is string => typeof value === 'string'));
  const existingBarcodes = new Set(matches.map(row => row.barcode).filter((value): value is string => typeof value === 'string'));
  const duplicates = parsed.data.rows.flatMap(row => {
    const fields = [
      ...(existingSkus.has(row.sku.toLowerCase()) ? ['sku'] : []),
      ...(row.barcode && existingBarcodes.has(row.barcode) ? ['barcode'] : [])
    ];
    return fields.length ? [{ rowNumber: row.rowNumber, fields }] : [];
  });
  return NextResponse.json({ duplicates }, { headers: noStore });
}
