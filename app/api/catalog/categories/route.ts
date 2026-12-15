import { configuredProductTypes } from '@/lib/catalog/product-types';
import { NextResponse } from 'next/server';
import { getAuthenticatedUser } from '@/lib/auth/current-user';
import { hasPermission } from '@/lib/auth/permissions';
import { catalogCategoryCommandSchema } from '@/lib/validation/product';
import { updateCatalogCategoryInTransaction } from '@/modules/catalog/categories';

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
  if (!hasPermission(context.user.role, 'products.manage')) return NextResponse.json({ error: 'You do not have permission to manage product categories.' }, { status: 403, headers: noStore });
  const raw = await request.text();
  if (Buffer.byteLength(raw) > 4096) return NextResponse.json({ error: 'Category request is too large.' }, { status: 413, headers: noStore });
  let body: unknown = null;
  try { body = JSON.parse(raw); } catch { /* schema returns a generic error */ }
  const parsed = catalogCategoryCommandSchema.safeParse(body);
  if (!parsed.success) return NextResponse.json({ error: 'Check the category name and try again.' }, { status: 400, headers: noStore });

  const session = context.database.client.startSession();
  try {
    let result: Awaited<ReturnType<typeof updateCatalogCategoryInTransaction>> | undefined;
    await session.withTransaction(async () => {
      result = await updateCatalogCategoryInTransaction(context.database, session, { id: context.user.id, name: context.user.name }, parsed.data);
    });
    return NextResponse.json({
      categories: result!.config.categories,
      inactiveCategories: result!.config.inactiveCategories || [],
      productTypes: configuredProductTypes(result!.config),
      ...(result!.config.productBrands ? { productBrands: result!.config.productBrands } : {}),
      revision: result!.config.revision || 1,
      duplicate: result!.duplicate
    }, { status: 200, headers: noStore });
  } catch (error) {
    const message = error instanceof Error ? error.message : '';
    const errors: Record<string, [string, number]> = {
      CATALOG_LIMIT: ['The catalogue type limit has been reached.', 409],
      CATALOG_CONFIG_NOT_FOUND: ['Product catalogue settings are unavailable.', 503],
      CATALOG_CATEGORY_REVISION_CONFLICT: ['Catalogue options changed on another device. Reload the page and try again.', 409],
      CATALOG_CATEGORY_EVENT_ID_CONFLICT: ['This category request conflicts with another saved change.', 409],
      CATALOG_CATEGORY_EXISTS: ['That option already exists. Activate it from the list instead.', 409],
      CATALOG_CATEGORY_NOT_FOUND: ['That option no longer exists. Reload the page and try again.', 404],
      CATALOG_CATEGORY_NO_CHANGE: ['That option is unchanged.', 400]
    };
    if (errors[message]) return NextResponse.json({ error: errors[message][0] }, { status: errors[message][1], headers: noStore });
    if ((error as { code?: number }).code === 11000) return NextResponse.json({ error: 'This category change was already recorded.' }, { status: 409, headers: noStore });
    return NextResponse.json({ error: 'Category changes could not be saved.' }, { status: 500, headers: noStore });
  } finally { await session.endSession(); }
}
