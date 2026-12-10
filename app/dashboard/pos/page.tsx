import Link from 'next/link';
import { ChevronLeft, ShoppingCart } from 'lucide-react';
import Decimal from 'decimal.js';
import { requireUser } from '@/lib/auth/current-user';
import { hasPermission } from '@/lib/auth/permissions';
import { PosWorkspace } from './pos-workspace';

export const dynamic = 'force-dynamic';

export default async function PosPage() {
  const { user, database } = await requireUser();
  if (!hasPermission(user.role, 'sales.create')) return <main className="offline-page"><h1>Access denied</h1><p>Your role cannot create sales.</p><Link href="/dashboard">Back to overview</Link></main>;
  const [products, stock, customers, config, customerBalances, cashSession] = await Promise.all([
    database.collection('products').find({ active: true }, { projection: { _id: 0, id: 1, name: 1, sku: 1, barcode: 1, category: 1, type: 1, unitId: 1, retailPrice: 1, wholesalePrice: 1, trackStock: 1 }, sort: { name: 1 }, limit: 400 }).toArray(),
    database.collection('stock_balances').find({ locationId: 'aquarium-shop' }, { projection: { _id: 0, productId: 1, onHand: 1, reserved: 1, offlineAllocated: 1 } }).toArray(),
    database.collection('customers').find({ active: true }, { projection: { _id: 0, id: 1, name: 1, companyName: 1, type: 1, creditLimit: 1 }, sort: { name: 1 }, limit: 500 }).toArray(),
    database.collection<{ _id: string; units: Array<{ id: string; name: string; precision: number }> }>('catalog_config').findOne({ _id: 'main' }, { projection: { units: 1 } }),
    database.collection('customer_balances').find({}, { projection: { _id: 0, customerId: 1, advance: 1 } }).toArray(),
    database.collection<{ id: string; registerName: string; status: string }>('cash_sessions').findOne({ cashierUserId: user.id, divisionId: 'aquarium-shop', locationId: 'aquarium-shop', status: 'open' }, { projection: { _id: 0, id: 1, registerName: 1, status: 1 } })
  ]);
  const stockByProduct = new Map(stock.map(row => [String(row.productId), row]));
  const advanceByCustomer = new Map(customerBalances.map(row => [String(row.customerId), String(row.advance || '0.00')]));
  const units = config?.units || [];
  const safeProducts = products.map(product => {
    const balance = stockByProduct.get(String(product.id));
    const onHand = new Decimal(String(balance?.onHand || '0')), reserved = new Decimal(String(balance?.reserved || '0')), allocated = new Decimal(String(balance?.offlineAllocated || '0'));
    return {
      id: String(product.id), name: String(product.name), sku: String(product.sku), ...(product.barcode ? { barcode: String(product.barcode) } : {}),
      category: String(product.category || 'Uncategorized'), type: String(product.type), unitId: String(product.unitId),
      unitName: units.find(unit => unit.id === product.unitId)?.name || String(product.unitId),
      retailPrice: String(product.retailPrice), ...(product.wholesalePrice ? { wholesalePrice: String(product.wholesalePrice) } : {}),
      trackStock: Boolean(product.trackStock), available: Decimal.max(0, onHand.minus(reserved).minus(allocated)).toFixed(3)
    };
  });
  const safeCustomers = customers.map(customer => ({ id: String(customer.id), name: String(customer.name), companyName: String(customer.companyName || ''), type: String(customer.type), creditLimit: String(customer.creditLimit || '0.00'), advance: advanceByCustomer.get(String(customer.id)) || '0.00' }));
  return <main className="dashboard-shell"><aside className="dashboard-side"><Link className="brand" href="/dashboard"><span className="brand-mark">BW</span><span><b>Blue Water</b><small>AQUARIUM</small></span></Link><p className="side-label">WORKSPACE</p><nav><Link className="side-link" href="/dashboard">Overview</Link><Link className="side-link active" href="/dashboard/pos">Shop POS</Link><Link className="side-link" href="/dashboard/cash-registers">Cash registers</Link><Link className="side-link" href="/dashboard/products">Products</Link><Link className="side-link" href="/dashboard/customers">Customers</Link></nav><span className="side-spacer"/><p className="side-label">LKR · ASIA/COLOMBO</p></aside><section className="dashboard-main dashboard-main-wide"><div className="page-back"><Link href="/dashboard"><ChevronLeft size={15}/> Overview</Link></div><header className="dashboard-top"><div><p className="eyebrow">SHOP TRANSACTIONS</p><h1>Point of sale</h1></div><span className="user-chip">{user.name}</span></header><div className="module-intro"><div className="module-icon"><ShoppingCart size={20}/></div><div><h2>New shop sale</h2><p>Prices, available stock, credit limits and accounting are checked on the server when the invoice is posted.</p></div></div>{safeProducts.length ? <PosWorkspace products={safeProducts} customers={safeCustomers} cashSession={cashSession ? { id: cashSession.id, registerName: cashSession.registerName } : null} userId={user.id} canDiscount={hasPermission(user.role, 'sales.discount')} canCredit={hasPermission(user.role, 'sales.credit')}/> : <div className="empty-state"><h3>No products in the catalogue</h3><p>Add products before starting a shop sale.</p><Link href="/dashboard/products">Open product catalogue</Link></div>}</section></main>;
}
