import Link from 'next/link';
import { ChevronLeft, UsersRound } from 'lucide-react';
import { requireUser } from '@/lib/auth/current-user';
import { hasPermission } from '@/lib/auth/permissions';
import { CustomerForm } from './customer-form';
import { CustomerTable, type CustomerRow } from './customer-table';
import { PaymentForm } from '../payments/payment-form';

export const dynamic = 'force-dynamic';

export default async function CustomersPage() {
  const { user, database } = await requireUser();
  if (!hasPermission(user.role, 'customers.read')) return <main className="offline-page"><h1>Access denied</h1><p>Your role cannot view customer accounts.</p><Link href="/dashboard">Back to overview</Link></main>;
  const [customers, balances, cashSession] = await Promise.all([
    database.collection('customers').find({ active: true }, { projection: { _id: 0 }, sort: { name: 1 }, limit: 200 }).toArray(),
    hasPermission(user.role, 'customers.payment') ? database.collection('customer_balances').find({}, { projection: { _id: 0, customerId: 1, balance: 1, advance: 1 } }).toArray() : Promise.resolve([]),
    hasPermission(user.role, 'sales.create') ? database.collection('cash_sessions').findOne({ cashierUserId: user.id, status: 'open' }, { projection: { _id: 0, id: 1, registerName: 1, divisionId: 1 } }) : Promise.resolve(null)
  ]);
  const serverRows: CustomerRow[] = customers.map(row => ({
    id: String(row.id), name: String(row.name), phone: String(row.phone || ''), email: String(row.email || ''),
    type: String(row.type || 'retail'), creditLimit: String(row.creditLimit || '0.00'), address: String(row.address || '')
  }));
  const balanceByCustomer = new Map(balances.map(row => [String(row.customerId), String(row.balance || '0.00')]));
  const paymentParties = customers.map(row => ({ id: String(row.id), name: String(row.name), balance: balanceByCustomer.get(String(row.id)) || '0.00' }));
  const safeCashSession = cashSession ? { id: String(cashSession.id), registerName: String(cashSession.registerName), divisionId: String(cashSession.divisionId) } : null;
  return <main className="dashboard-shell"><aside className="dashboard-side"><Link className="brand" href="/dashboard"><span className="brand-mark">BW</span><span><b>Blue Water</b><small>AQUARIUM</small></span></Link><p className="side-label">WORKSPACE</p><nav><Link className="side-link" href="/dashboard">Overview</Link><Link className="side-link" href="/dashboard/pos">Shop POS</Link><Link className="side-link" href="/dashboard/sales">Sales history</Link><Link className="side-link" href="/dashboard/inventory">Inventory</Link><Link className="side-link" href="/dashboard/products">Products</Link><Link className="side-link active" href="/dashboard/customers">Customers</Link><Link className="side-link" href="/dashboard/suppliers">Suppliers</Link><Link className="side-link" href="/dashboard/purchases">Purchases</Link></nav><span className="side-spacer" /><p className="side-label">LKR · ASIA/COLOMBO</p></aside><section className="dashboard-main"><div className="page-back"><Link href="/dashboard"><ChevronLeft size={15}/> Overview</Link></div><header className="dashboard-top"><h1>Customer accounts</h1><span className="user-chip">{user.name}</span></header><div className="module-intro"><div className="module-icon"><UsersRound size={20}/></div><div><p className="eyebrow">CENTRAL CUSTOMER LEDGER</p><h2>Customers</h2><p>Shared customer records for shop, farm and service transactions.</p></div></div>{hasPermission(user.role, 'customers.manage') && <CustomerForm userId={user.id}/>}<PaymentForm kind="customer" parties={paymentParties} userId={user.id} canPay={hasPermission(user.role, 'customers.payment')} cashSession={safeCashSession}/><CustomerTable serverRows={serverRows} canViewStatements={hasPermission(user.role, 'accounting.read')} userId={user.id} role={user.role}/></section></main>;
}
