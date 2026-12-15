import Link from 'next/link';
import { Boxes, ChevronLeft } from 'lucide-react';
import { requireUser } from '@/lib/auth/current-user';
import { hasPermission } from '@/lib/auth/permissions';
import { ProductForm } from './product-form';
import { legacyProductBrands, type ProductBrand } from '@/lib/catalog/product-brands';
import { configuredProductTypes, type ProductTypeOption } from '@/lib/catalog/product-types';
import { ProductCategoryManager } from './category-manager';
import { ProductImporter } from './product-importer';
import { ProductTable, type ProductRow } from './product-table';
import { defaultBusinessSettings, readBusinessSettings } from '@/lib/settings/business-settings';

import { pagination } from '@/lib/pagination';
import { ListPagination } from '../list-pagination';

export const dynamic = 'force-dynamic';

export default async function ProductsPage({ searchParams }: { searchParams: Promise<{ page?: string; inactive?: string }> }) {
  const { user, database } = await requireUser();
  if (!hasPermission(user.role, 'products.read')) return <section className="offline-page"><h1>Access denied</h1><p>Your role cannot view the product catalogue.</p><Link href="/dashboard">Back to overview</Link></section>;
  const canManage = hasPermission(user.role, 'products.manage');
  const params = await searchParams;
  const showInactive = canManage && params.inactive === '1';
  const filter = canManage ? (showInactive ? {} : { active: { $ne: false } }) : { active: true };
  const records = database.collection('products');
  const paging = pagination(params.page, await records.countDocuments(filter));
  const [products, importReference, config, suppliers, business] = await Promise.all([
    records.find(filter, { projection: { _id: 0 }, sort: { name: 1, _id: 1 }, skip: paging.offset, limit: paging.pageSize }).toArray(),
    canManage ? records.find({}, { projection: { _id: 0, id: 1, sku: 1, barcode: 1 }, sort: { name: 1 }, limit: 200 }).toArray() : Promise.resolve([]),
    database.collection<{ _id: string; categories: string[]; inactiveCategories?: string[]; productTypes?: ProductTypeOption[]; productBrands?: ProductBrand[]; revision?: number; units: Array<{ id: string; name: string; precision: number }> }>('catalog_config').findOne({ _id: 'main' }, { projection: { categories: 1, inactiveCategories: 1, productTypes: 1, productBrands: 1, revision: 1, units: 1 } }),
    canManage ? database.collection<{ id: string; name: string }>('suppliers').find({ active: true }, { projection: { _id: 0, id: 1, name: 1 }, sort: { name: 1 }, limit: 500 }).toArray() : Promise.resolve([]),
    database.collection<{ _id: string; settings?: unknown }>('business_config').findOne({ _id: 'main' }, { projection: { settings: 1 } })
  ]);
  const showCost = hasPermission(user.role, 'accounting.read');
  const inactiveCategories = config?.inactiveCategories || [];
  const productTypes = configuredProductTypes(config).slice();
  const productBrands = canManage ? (config?.productBrands ?? legacyProductBrands(await records.distinct('brand', { brand: { $type: 'string', $ne: '' } }))) : [];
  const activeBrands = productBrands.filter(brand => !brand.inactive).map(brand => brand.label);
  const activeTypes = productTypes.filter(type => !type.inactive);
  const activeCategories = (config?.categories || []).filter(category => !inactiveCategories.includes(category));
  const lowStockDefault = business?.settings ? readBusinessSettings(business.settings).defaultLowStockLevel : defaultBusinessSettings.defaultLowStockLevel;
  const serverRows: ProductRow[] = products.map(row => ({
    id: String(row.id), name: String(row.name), type: String(row.type || 'equipment'), sku: String(row.sku),
    barcode: String(row.barcode || ''), category: String(row.category), description: String(row.description || ''), brand: String(row.brand || ''),
    ...(canManage && typeof row.supplierId === 'string' ? { supplierId: row.supplierId, supplierName: String(row.supplierName || '') } : {}), retailPrice: String(row.retailPrice),
    ...(showCost && row.wholesalePrice ? { wholesalePrice: String(row.wholesalePrice) } : {}), minimumStock: String(row.minimumStock || '0'),
    ...(showCost ? { cost: String(row.cost || '') } : {}), unitId: String(row.unitId), trackStock: row.trackStock !== false, active: row.active !== false, revision: Number(row.revision || 1)
  }));
  return <div className="dashboard-shell"><section className="dashboard-main"><div className="page-back"><Link href="/dashboard"><ChevronLeft size={15}/> Overview</Link></div><header className="dashboard-top"><h1>Product catalogue</h1><span className="user-chip">{user.name}</span></header><div className="module-intro"><div className="module-icon"><Boxes size={20}/></div><div><p className="eyebrow">CENTRAL INVENTORY</p><h2>Products</h2><p>One catalogue shared across the shop, farm and service divisions.</p></div></div>{canManage && <><ProductCategoryManager productBrands={productBrands} categories={config?.categories || []} inactiveCategories={inactiveCategories} productTypes={productTypes} revision={config?.revision || 1}/><ProductImporter brands={config?.productBrands} productTypes={activeTypes} categories={activeCategories} units={config?.units || []} suppliers={suppliers} existingProducts={importReference.map(({ id, sku, barcode }) => ({ id: String(id), sku: String(sku || ''), barcode: String(barcode || '') }))} userId={user.id} role={user.role}/><ProductForm brands={activeBrands} productTypes={activeTypes} categories={activeCategories} units={config?.units || []} suppliers={suppliers} userId={user.id} defaultLowStockLevel={lowStockDefault}/></>}<ProductTable brands={activeBrands} productTypes={productTypes} key={paging.page + ':' + showInactive} includePending={paging.page === 1} serverShowInactive={showInactive} serverRows={serverRows} showCost={showCost} units={config?.units || []} categories={activeCategories} suppliers={suppliers} userId={user.id} role={user.role} canManage={canManage}/><ListPagination pathname="/dashboard/products" params={params} paging={paging} label="Products"/></section></div>;
}
