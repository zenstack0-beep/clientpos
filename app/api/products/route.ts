import { productSkuKey } from '@/lib/catalog/product-codes';
import { isAllowedProductBrand, type ProductBrand } from '@/lib/catalog/product-brands';
import { isActiveProductType, type ProductTypeOption } from '@/lib/catalog/product-types';
import { randomUUID } from 'node:crypto';
import { Decimal128 } from 'mongodb';
import { NextResponse } from 'next/server';
import { getAuthenticatedUser } from '@/lib/auth/current-user';
import { hasPermission } from '@/lib/auth/permissions';
import { decimal } from '@/lib/financial/decimal';
import { productQuerySchema, productSchema } from '@/lib/validation/product';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const escapeRegex = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

function publicProduct(product: Record<string, unknown>, showCost: boolean, showSupplier: boolean) {
  const { cost, wholesalePrice, supplierId, supplierName, ...publicFields } = product;
  return { ...publicFields, ...(showSupplier && supplierId ? { supplierId, supplierName } : {}), retailPrice: String(product.retailPrice), minimumStock: String(product.minimumStock), ...(showCost ? { cost: String(cost), wholesalePrice: wholesalePrice ? String(wholesalePrice) : null } : {}) };
}

export async function GET(request: Request) {
  const context = await getAuthenticatedUser();
  if (!context) return NextResponse.json({ error: 'Please sign in again.' }, { status: 401 });
  if (!hasPermission(context.user.role, 'products.read')) return NextResponse.json({ error: 'You do not have permission to view products.' }, { status: 403 });
  const params = Object.fromEntries(new URL(request.url).searchParams.entries());
  const query = productQuerySchema.safeParse(params);
  if (!query.success) return NextResponse.json({ error: 'Invalid product query.' }, { status: 400 });
  const filter: Record<string, unknown> = {};
  if (query.data.active) filter.active = query.data.active === 'true';
  if (query.data.category) filter.category = query.data.category;
  if (query.data.search) filter.$or = ['name','sku','barcode'].map(key => ({ [key]: { $regex: escapeRegex(query.data.search!), $options: 'i' } }));
  const products = await context.database.collection('products').find(filter, { projection: { _id: 0, hash: 0 }, limit: 200, sort: { name: 1 } }).toArray();
  const showCost = hasPermission(context.user.role, 'accounting.read');
  const showSupplier = hasPermission(context.user.role, 'suppliers.manage');
  return NextResponse.json({ products: products.map(product => publicProduct(product as Record<string, unknown>, showCost, showSupplier)) }, { headers: { 'Cache-Control': 'no-store' } });
}

export async function POST(request: Request) {
  const context = await getAuthenticatedUser();
  if (!context) return NextResponse.json({ error: 'Please sign in again.' }, { status: 401 });
  if (!hasPermission(context.user.role, 'products.manage')) return NextResponse.json({ error: 'You do not have permission to manage products.' }, { status: 403 });
  const raw = await request.text();
  if (Buffer.byteLength(raw) > 16_384) return NextResponse.json({ error: 'Product request is too large.' }, { status: 413 });
  let body: unknown = null;
  try { body = JSON.parse(raw); } catch { /* handled by schema validation */ }
  const parsed = productSchema.safeParse(body);
  if (!parsed.success) return NextResponse.json({ error: 'Check the product details and try again.' }, { status: 400 });
  const config = await context.database.collection<{ _id: string; categories?: string[]; inactiveCategories?: string[]; productTypes?: ProductTypeOption[]; productBrands?: ProductBrand[]; units?: Array<{ id: string; precision: number }> }>('catalog_config').findOne({ _id: 'main' }, { projection: { categories: 1, inactiveCategories: 1, productTypes: 1, productBrands: 1, units: 1 } });
  const unit = config?.units?.find(value => value.id === parsed.data.unitId);
  const activeCategories = config?.categories?.filter(category => !config.inactiveCategories?.includes(category)) || [];
  if (!activeCategories.includes(parsed.data.category) || !isActiveProductType(parsed.data.type, config) || !isAllowedProductBrand(parsed.data.brand, config) || !unit) return NextResponse.json({ error: 'Choose an active configured category, type, brand (if selected) and unit.' }, { status: 400 });
  const supplier = parsed.data.supplierId ? await context.database.collection<{ id: string; name: string }>('suppliers').findOne({ id: parsed.data.supplierId, active: true }, { projection: { _id: 0, id: 1, name: 1 } }) : null;
  if (parsed.data.supplierId && !supplier) return NextResponse.json({ error: 'Choose an active supplier.' }, { status: 400 });
  if (decimal(parsed.data.minimumStock).decimalPlaces() > unit.precision) return NextResponse.json({ error: `This unit supports at most ${unit.precision} decimal places.` }, { status: 400 });
  if (parsed.data.wholesalePrice && decimal(parsed.data.wholesalePrice).isPositive() && decimal(parsed.data.wholesalePrice).lt(parsed.data.cost)) return NextResponse.json({ error: 'Wholesale price cannot be below purchase cost.' }, { status: 400 });
  if (decimal(parsed.data.retailPrice).lt(parsed.data.cost)) return NextResponse.json({ error: 'Retail price cannot be below purchase cost.' }, { status: 400 });
  const now = new Date(), id = randomUUID();
  const product = {
    id, name: parsed.data.name, sku: parsed.data.sku, skuNormalized: productSkuKey(parsed.data.sku, id),
    ...(parsed.data.barcode ? { barcode: parsed.data.barcode } : {}), description: parsed.data.description, brand: parsed.data.brand,
    ...(supplier ? { supplierId: supplier.id, supplierName: supplier.name } : {}),
    category: parsed.data.category, type: parsed.data.type, unitId: parsed.data.unitId,
    cost: Decimal128.fromString(parsed.data.cost), retailPrice: Decimal128.fromString(parsed.data.retailPrice),
    ...(parsed.data.wholesalePrice ? { wholesalePrice: Decimal128.fromString(parsed.data.wholesalePrice) } : {}),
    minimumStock: Decimal128.fromString(parsed.data.minimumStock), trackStock: parsed.data.trackStock,
    active: true, revision: 1, createdBy: context.user.id, createdAt: now, updatedAt: now
  };
  try { await context.database.collection('products').insertOne(product); }
  catch (error) { if ((error as { code?: number }).code === 11000) return NextResponse.json({ error: 'SKU or barcode already exists.' }, { status: 409 }); throw error; }
  return NextResponse.json({ product: publicProduct(product as unknown as Record<string, unknown>, hasPermission(context.user.role, 'accounting.read'), hasPermission(context.user.role, 'suppliers.manage')) }, { status: 201, headers: { 'Cache-Control': 'no-store' } });
}
