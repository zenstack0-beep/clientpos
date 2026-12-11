import Link from 'next/link';
import { ChevronLeft, PackageCheck } from 'lucide-react';
import { requireUser } from '@/lib/auth/current-user';
import { hasPermission } from '@/lib/auth/permissions';
import { PurchaseForm } from './purchase-form';
import { PurchaseTable, type PurchaseRow } from './purchase-table';

export const dynamic = 'force-dynamic';

const divisionNames: Record<string, string> = { 'aquarium-shop': 'Aquarium Shop', 'fish-farm': 'Fish Farm', 'aquarium-service': 'Aquarium Service' };

export default async function PurchasesPage() {
  const { user, database } = await requireUser();
  if (!hasPermission(user.role, 'purchases.manage')) return <main className="offline-page"><h1>Access denied</h1><p>Your role cannot record purchases.</p><Link href="/dashboard">Back to overview</Link></main>;
  const [suppliers, products, locations, config, purchases, supplierBalances, activeCashSession] = await Promise.all([
    database.collection('suppliers').find({ active: true }, { projection: { _id: 0, id: 1, name: 1 }, sort: { name: 1 }, limit: 500 }).toArray(),
    database.collection('products').find({ active: true, trackStock: true }, { projection: { _id: 0, id: 1, name: 1, sku: 1, unitId: 1, cost: 1 }, sort: { name: 1 }, limit: 500 }).toArray(),
    database.collection('inventory_locations').find({ active: true }, { projection: { _id: 0, id: 1, name: 1, divisionIds: 1 }, sort: { name: 1 } }).toArray(),
    database.collection<{ _id: string; units: Array<{ id: string; name: string; precision: number }> }>('catalog_config').findOne({ _id: 'main' }, { projection: { units: 1 } }),
    database.collection('purchases').find({}, { projection: { _id: 0, id: 1, purchaseNumber: 1, supplierInvoiceNumber: 1, supplierName: 1, divisionId: 1, totalAmount: 1, paidAmount: 1, dueAmount: 1, occurredAt: 1 }, sort: { createdAt: -1 }, limit: 100 }).toArray(),
    database.collection('supplier_balances').find({}, { projection: { _id: 0, supplierId: 1, advance: 1 } }).toArray(),
    database.collection<{ id: string; divisionId: string }>('cash_sessions').findOne({ cashierUserId: user.id, status: 'open' }, { projection: { _id: 0, id: 1, divisionId: 1 } })
  ]);
  const advanceBySupplier = new Map(supplierBalances.map(row => [String(row.supplierId), String(row.advance || '0.00')]));
  const safeSuppliers = suppliers.map(row => ({ id: String(row.id), name: String(row.name), advance: advanceBySupplier.get(String(row.id)) || '0.00' }));
  const safeProducts = products.map(row => ({ id: String(row.id), name: String(row.name), sku: String(row.sku), unitId: String(row.unitId), unitName: config?.units.find(unit => unit.id === row.unitId)?.name || String(row.unitId), latestCost: String(row.cost || '0.00') }));
  const safeLocations = locations.map(row => ({ id: String(row.id), name: String(row.name), divisionIds: Array.isArray(row.divisionIds) ? row.divisionIds.map(String) : [] }));
  const serverRows: PurchaseRow[] = purchases.map(row => ({
    id: String(row.id), purchaseNumber: String(row.purchaseNumber), supplierInvoiceNumber: String(row.supplierInvoiceNumber), supplierName: String(row.supplierName),
    division: divisionNames[String(row.divisionId)] || String(row.divisionId), totalAmount: String(row.totalAmount), paidAmount: String(row.paidAmount), dueAmount: String(row.dueAmount),
    occurredAt: row.occurredAt ? new Date(String(row.occurredAt)).toISOString() : '', status: 'received'
  }));
  return <main className="dashboard-shell"><aside className="dashboard-side"><Link className="brand" href="/dashboard"><span className="brand-mark">BW</span><span><b>Blue Water</b><small>AQUARIUM</small></span></Link><p className="side-label">WORKSPACE</p><nav><Link className="side-link" href="/dashboard">Overview</Link><Link className="side-link" href="/dashboard/pos">Shop POS</Link><Link className="side-link" href="/dashboard/products">Products</Link><Link className="side-link" href="/dashboard/customers">Customers</Link><Link className="side-link" href="/dashboard/suppliers">Suppliers</Link><Link className="side-link active" href="/dashboard/purchases">Purchases</Link></nav><span className="side-spacer"/><p className="side-label">LKR · ASIA/COLOMBO</p></aside><section className="dashboard-main"><div className="page-back"><Link href="/dashboard"><ChevronLeft size={15}/> Overview</Link></div><header className="dashboard-top"><h1>Purchases and goods received</h1><span className="user-chip">{user.name}</span></header><div className="module-intro"><div className="module-icon"><PackageCheck size={20}/></div><div><p className="eyebrow">SUPPLIER INVOICES · INVENTORY RECEIPTS</p><h2>Purchases</h2><p>Receiving is transactional: stock, weighted average cost, supplier payable, and journal entry post together.</p></div></div><PurchaseForm products={safeProducts} suppliers={safeSuppliers} locations={safeLocations} userId={user.id} activeCashSession={activeCashSession ? { id: String(activeCashSession.id), divisionId: String(activeCashSession.divisionId) } : undefined}/><PurchaseTable serverRows={serverRows} userId={user.id} role={user.role}/></section></main>;
}
