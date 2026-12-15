import { NextResponse } from 'next/server';
import { getAuthenticatedUser } from '@/lib/auth/current-user';
import { hasPermission } from '@/lib/auth/permissions';
import { productUpdateCommandSchema } from '@/lib/validation/product';
import { publicProductRecord, updateProductInTransaction, type ProductRecord } from '@/modules/catalog/products';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
const noStore = { 'Cache-Control': 'no-store' };

function originAllowed(request: Request) {
  const origin = request.headers.get('origin');
  if (!origin) return true;
  try { return new URL(origin).host === new URL(request.url).host; } catch { return false; }
}

export async function GET(request: Request, { params }: { params: Promise<{ productId: string }> }) {
  if (!originAllowed(request)) return NextResponse.json({ error: 'Cross-origin request rejected.' }, { status: 403, headers: noStore });
  const context = await getAuthenticatedUser();
  if (!context) return NextResponse.json({ error: 'Please sign in again.' }, { status: 401, headers: noStore });
  if (!hasPermission(context.user.role, 'products.read')) return NextResponse.json({ error: 'You cannot view this product.' }, { status: 403, headers: noStore });
  const { productId } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(productId)) return NextResponse.json({ error: 'The product ID is invalid.' }, { status: 400, headers: noStore });
  const product = await context.database.collection<ProductRecord>('products').findOne({ id: productId });
  if (!product) return NextResponse.json({ error: 'Product not found.' }, { status: 404, headers: noStore });
  const showPrices = hasPermission(context.user.role, 'accounting.read');
  const showSupplier = hasPermission(context.user.role, 'suppliers.manage');
  const history = await context.database.collection('product_price_history').find({ productId }, { projection: { _id: 0, id: 1, oldRetailPrice: 1, newRetailPrice: 1, oldWholesalePrice: 1, newWholesalePrice: 1, changedByName: 1, occurredAt: 1 } }).sort({ occurredAt: -1 }).limit(50).toArray();
  return NextResponse.json({
    product: publicProductRecord(product, showPrices, showSupplier),
    priceHistory: history.map(row => ({
      id: String(row.id), oldRetailPrice: String(row.oldRetailPrice), newRetailPrice: String(row.newRetailPrice),
      ...(showPrices ? { oldWholesalePrice: row.oldWholesalePrice ? String(row.oldWholesalePrice) : null, newWholesalePrice: row.newWholesalePrice ? String(row.newWholesalePrice) : null } : {}),
      changedByName: String(row.changedByName || 'Staff'), occurredAt: row.occurredAt instanceof Date ? row.occurredAt.toISOString() : new Date(0).toISOString()
    }))
  }, { headers: noStore });
}

export async function PATCH(request: Request, { params }: { params: Promise<{ productId: string }> }) {
  if (!originAllowed(request)) return NextResponse.json({ error: 'Cross-origin request rejected.' }, { status: 403, headers: noStore });
  const context = await getAuthenticatedUser();
  if (!context) return NextResponse.json({ error: 'Please sign in again.' }, { status: 401, headers: noStore });
  if (!hasPermission(context.user.role, 'products.manage')) return NextResponse.json({ error: 'You cannot edit products.' }, { status: 403, headers: noStore });
  const { productId } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(productId)) return NextResponse.json({ error: 'The product ID is invalid.' }, { status: 400, headers: noStore });
  const raw = await request.text();
  if (Buffer.byteLength(raw) > 16_384) return NextResponse.json({ error: 'Product update is too large.' }, { status: 413, headers: noStore });
  let body: unknown = null;
  try { body = JSON.parse(raw); } catch { /* schema returns a safe error */ }
  const parsed = productUpdateCommandSchema.safeParse(body);
  if (!parsed.success) return NextResponse.json({ error: 'Check the product fields and try again.' }, { status: 400, headers: noStore });
  if (parsed.data.changes.wholesalePrice !== undefined && !hasPermission(context.user.role, 'accounting.read')) return NextResponse.json({ error: 'You cannot change wholesale pricing.' }, { status: 403, headers: noStore });
  const session = context.database.client.startSession();
  try {
    let result: Awaited<ReturnType<typeof updateProductInTransaction>> | undefined;
    await session.withTransaction(async () => {
      result = await updateProductInTransaction(context.database, session, { id: context.user.id, name: context.user.name }, productId, parsed.data);
    });
    return NextResponse.json({ product: publicProductRecord(result!.product, hasPermission(context.user.role, 'accounting.read'), hasPermission(context.user.role, 'suppliers.manage')), duplicate: result!.duplicate }, { status: 200, headers: noStore });
  } catch (error) {
    const message = error instanceof Error ? error.message : '';
    const errors: Record<string, [string, number]> = {
      PRODUCT_NOT_FOUND: ['Product not found.', 404],
      PRODUCT_REVISION_CONFLICT: ['This product changed on another device. Reload it before saving.', 409],
      PRODUCT_EVENT_ID_CONFLICT: ['This update ID conflicts with an existing product change.', 409],
      PRODUCT_BRAND_UNAVAILABLE: ['Choose an active configured brand or No brand.', 400],
      PRODUCT_TYPE_UNAVAILABLE: ['Choose an active configured product type.', 400],
      PRODUCT_CATEGORY_UNAVAILABLE: ['Choose an active configured product category.', 400],
      PRODUCT_SUPPLIER_UNAVAILABLE: ['Choose an active supplier.', 400],
      PRODUCT_UNIT_PRECISION_INVALID: ['The minimum stock does not match this product unit precision.', 400],
      PRODUCT_PRICE_BELOW_COST: ['Selling prices cannot be below the latest purchase cost.', 400],
      PRODUCT_NO_CHANGE: ['There are no product changes to save.', 400]
    };
    if (errors[message]) return NextResponse.json({ error: errors[message][0] }, { status: errors[message][1], headers: noStore });
    if ((error as { code?: number }).code === 11000) return NextResponse.json({ error: 'That SKU or barcode is already assigned to another product.' }, { status: 409, headers: noStore });
    return NextResponse.json({ error: 'Product update could not be saved.' }, { status: 500, headers: noStore });
  } finally { await session.endSession(); }
}
