import Link from 'next/link';
import { Boxes, ChevronLeft } from 'lucide-react';
import { requireUser } from '@/lib/auth/current-user';
import { hasPermission } from '@/lib/auth/permissions';
import { ProductForm } from './product-form';
import { ProductCategoryManager } from './category-manager';
import { ProductImporter } from './product-importer';
import { ProductTable, type ProductRow } from './product-table';

export const dynamic = 'force-dynamic';

export default async function ProductsPage() {
  const { user, database } = await requireUser();
  if (!hasPermission(user.role, 'products.read')) return <main className="offline-page"><h1>Access denied</h1><p>Your role cannot view the product catalogue.</p><Link href="/dashboard">Back to overview</Link></main>;
  const canManage = hasPermission(user.role, 'products.manage');
  const [products, config, suppliers] = await Promise.all([
    database.collection('products').find(hasPermission(user.role, 'products.manage') ? {} : { active: true }, { projection: { _id: 0 }, sort: { name: 1 }, limit: 200 }).toArray(),
    database.collection<{ _id: string; categories: string[]; inactiveCategories?: string[]; revision?: number; units: Array<{ id: string; name: string; precision: number }> }>('catalog_config').findOne({ _id: 'main' }, { projection: { categories: 1, inactiveCategories: 1, revision: 1, units: 1 } }),
    canManage ? database.collection<{ id: string; name: string }>('suppliers').find({ active: true }, { projection: { _id: 0, id: 1, name: 1 }, sort: { name: 1 }, limit: 500 }).toArray() : Promise.resolve([])
  ]);
  const showCost = hasPermission(user.role, 'accounting.read');
  const inactiveCategories = config?.inactiveCategories || [];
  const activeCategories = (config?.categories || []).filter(category => !inactiveCategories.includes(category));
  const serverRows: ProductRow[] = products.map(row => ({
    id: String(row.id), name: String(row.name), type: String(row.type || 'equipment'), sku: String(row.sku),
    barcode: String(row.barcode || ''), category: String(row.category), description: String(row.description || ''), brand: String(row.brand || ''),
    ...(canManage && typeof row.supplierId === 'string' ? { supplierId: row.supplierId, supplierName: String(row.supplierName || '') } : {}), retailPrice: String(row.retailPrice),
    ...(showCost && row.wholesalePrice ? { wholesalePrice: String(row.wholesalePrice) } : {}), minimumStock: String(row.minimumStock || '0'),
    ...(showCost ? { cost: String(row.cost || '') } : {}), unitId: String(row.unitId), trackStock: row.trackStock !== false, active: row.active !== false, revision: Number(row.revision || 1)
  }));
  return <main className="dashboard-shell"><aside className="dashboard-side"><Link className="brand" href="/dashboard"><span className="brand-mark">BW</span><span><b>Blue Water</b><small>AQUARIUM</small></span></Link><p className="side-label">WORKSPACE</p><nav><Link className="side-link" href="/dashboard">Overview</Link><Link className="side-link" href="/dashboard/pos">Shop POS</Link><Link className="side-link active" href="/dashboard/products">Products</Link><Link className="side-link" href="/dashboard/customers">Customers</Link></nav><span className="side-spacer" /><p className="side-label">LKR · ASIA/COLOMBO</p></aside><section className="dashboard-main"><div className="page-back"><Link href="/dashboard"><ChevronLeft size={15}/> Overview</Link></div><header className="dashboard-top"><h1>Product catalogue</h1><span className="user-chip">{user.name}</span></header><div className="module-intro"><div className="module-icon"><Boxes size={20}/></div><div><p className="eyebrow">CENTRAL INVENTORY</p><h2>Products</h2><p>One catalogue shared across the shop, farm and service divisions.</p></div></div>{canManage && <><ProductCategoryManager key={config?.revision || 1} categories={config?.categories || []} inactiveCategories={inactiveCategories} revision={config?.revision || 1}/><ProductImporter categories={activeCategories} units={config?.units || []} suppliers={suppliers} existingProducts={serverRows.map(({ id, sku, barcode }) => ({ id, sku, barcode }))} userId={user.id} role={user.role}/><ProductForm categories={activeCategories} units={config?.units || []} suppliers={suppliers} userId={user.id}/></>}<ProductTable serverRows={serverRows} showCost={showCost} units={config?.units || []} categories={activeCategories} suppliers={suppliers} userId={user.id} role={user.role} canManage={canManage}/></section></main>;
}
