import Link from 'next/link';
import { ChevronLeft, Truck } from 'lucide-react';
import { requireUser } from '@/lib/auth/current-user';
import { hasPermission } from '@/lib/auth/permissions';
import { SupplierForm } from './supplier-form';
import { PaymentForm } from '../payments/payment-form';

export const dynamic = 'force-dynamic';

export default async function SuppliersPage() {
  const { user, database } = await requireUser();
  if (!hasPermission(user.role, 'suppliers.manage')) return <main className="offline-page"><h1>Access denied</h1><p>Your role cannot manage suppliers.</p><Link href="/dashboard">Back to overview</Link></main>;
  const [suppliers, balances, cashSession] = await Promise.all([
    database.collection('suppliers').find({ active: true }, { projection: { _id: 0, id: 1, name: 1, companyName: 1, phone: 1, email: 1, address: 1 }, sort: { name: 1 }, limit: 500 }).toArray(),
    hasPermission(user.role, 'suppliers.payment') ? database.collection('supplier_balances').find({}, { projection: { _id: 0, supplierId: 1, balance: 1, advance: 1 } }).toArray() : Promise.resolve([]),
    hasPermission(user.role, 'sales.create') ? database.collection('cash_sessions').findOne({ cashierUserId: user.id, status: 'open' }, { projection: { _id: 0, id: 1, registerName: 1, divisionId: 1 } }) : Promise.resolve(null)
  ]);
  const balanceBySupplier = new Map(balances.map(row => [String(row.supplierId), String(row.balance || '0.00')]));
  const paymentParties = suppliers.map(row => ({ id: String(row.id), name: String(row.name), balance: balanceBySupplier.get(String(row.id)) || '0.00' }));
  const canViewStatements = hasPermission(user.role, 'accounting.read');
  const safeCashSession = cashSession ? { id: String(cashSession.id), registerName: String(cashSession.registerName), divisionId: String(cashSession.divisionId) } : null;
  return <main className="dashboard-shell"><aside className="dashboard-side"><Link className="brand" href="/dashboard"><span className="brand-mark">BW</span><span><b>Blue Water</b><small>AQUARIUM</small></span></Link><p className="side-label">WORKSPACE</p><nav><Link className="side-link" href="/dashboard">Overview</Link><Link className="side-link" href="/dashboard/pos">Shop POS</Link><Link className="side-link" href="/dashboard/sales">Sales history</Link><Link className="side-link" href="/dashboard/inventory">Inventory</Link><Link className="side-link" href="/dashboard/products">Products</Link><Link className="side-link" href="/dashboard/customers">Customers</Link><Link className="side-link active" href="/dashboard/suppliers">Suppliers</Link><Link className="side-link" href="/dashboard/purchases">Purchases</Link></nav><span className="side-spacer"/><p className="side-label">LKR · ASIA/COLOMBO</p></aside><section className="dashboard-main"><div className="page-back"><Link href="/dashboard"><ChevronLeft size={15}/> Overview</Link></div><header className="dashboard-top"><h1>Suppliers</h1><span className="user-chip">{user.name}</span></header><div className="module-intro"><div className="module-icon"><Truck size={20}/></div><div><p className="eyebrow">CENTRAL SUPPLIER DIRECTORY</p><h2>Suppliers</h2><p>Supplier details support purchasing, goods received, and payable tracking.</p></div></div><SupplierForm/><PaymentForm kind="supplier" parties={paymentParties} userId={user.id} canPay={hasPermission(user.role, 'suppliers.payment')} cashSession={safeCashSession}/><div className="table-wrap"><table><thead><tr><th>Supplier</th><th>Company</th><th>Phone</th><th>Email</th><th>Address</th></tr></thead><tbody>{suppliers.map(row => <tr key={String(row.id)}><td><b>{canViewStatements ? <Link className="table-link" href={`/dashboard/suppliers/${String(row.id)}`}>{String(row.name)}</Link> : String(row.name)}</b></td><td>{String(row.companyName || '—')}</td><td>{String(row.phone || '—')}</td><td>{String(row.email || '—')}</td><td>{String(row.address || '—')}</td></tr>)}</tbody></table>{suppliers.length === 0 && <p className="table-empty">No suppliers yet.</p>}</div></section></main>;
}
