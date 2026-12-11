import Link from 'next/link';
import { ChevronLeft, Truck } from 'lucide-react';
import { requireUser } from '@/lib/auth/current-user';
import { hasPermission } from '@/lib/auth/permissions';
import { SupplierForm } from './supplier-form';
import { PaymentForm } from '../payments/payment-form';

import { pagination } from '@/lib/pagination';
import { ListPagination } from '../list-pagination';

export const dynamic = 'force-dynamic';

export default async function SuppliersPage({ searchParams }: { searchParams: Promise<{ page?: string }> }) {
  const { user, database } = await requireUser();
  if (!hasPermission(user.role, 'suppliers.manage')) return <section className="offline-page"><h1>Access denied</h1><p>Your role cannot manage suppliers.</p><Link href="/dashboard">Back to overview</Link></section>;
  const params = await searchParams;
  const records = database.collection('suppliers');
  const canPay = hasPermission(user.role, 'suppliers.payment');
  const paging = pagination(params.page, await records.countDocuments({ active: true }));
  const [suppliers, paymentOptions, balances, cashSession] = await Promise.all([
    records.find({ active: true }, { projection: { _id: 0, id: 1, name: 1, companyName: 1, phone: 1, email: 1, address: 1 }, sort: { name: 1, _id: 1 }, skip: paging.offset, limit: paging.pageSize }).toArray(),
    canPay ? records.find({ active: true }, { projection: { _id: 0, id: 1, name: 1 }, sort: { name: 1 }, limit: 500 }).toArray() : Promise.resolve([]),
    hasPermission(user.role, 'suppliers.payment') ? database.collection('supplier_balances').find({}, { projection: { _id: 0, supplierId: 1, balance: 1, advance: 1 } }).toArray() : Promise.resolve([]),
    hasPermission(user.role, 'sales.create') ? database.collection('cash_sessions').findOne({ cashierUserId: user.id, status: 'open' }, { projection: { _id: 0, id: 1, registerName: 1, divisionId: 1 } }) : Promise.resolve(null)
  ]);
  const balanceBySupplier = new Map(balances.map(row => [String(row.supplierId), String(row.balance || '0.00')]));
  const paymentParties = paymentOptions.map(row => ({ id: String(row.id), name: String(row.name), balance: balanceBySupplier.get(String(row.id)) || '0.00' }));
  const canViewStatements = hasPermission(user.role, 'accounting.read');
  const safeCashSession = cashSession ? { id: String(cashSession.id), registerName: String(cashSession.registerName), divisionId: String(cashSession.divisionId) } : null;
  return <div className="dashboard-shell"><section className="dashboard-main"><div className="page-back"><Link href="/dashboard"><ChevronLeft size={15}/> Overview</Link></div><header className="dashboard-top"><h1>Suppliers</h1><span className="user-chip">{user.name}</span></header><div className="module-intro"><div className="module-icon"><Truck size={20}/></div><div><p className="eyebrow">CENTRAL SUPPLIER DIRECTORY</p><h2>Suppliers</h2><p>Supplier details support purchasing, goods received, and payable tracking.</p></div></div><SupplierForm/><PaymentForm kind="supplier" parties={paymentParties} userId={user.id} canPay={canPay} cashSession={safeCashSession}/><div className="table-wrap"><table><thead><tr><th>Supplier</th><th>Company</th><th>Phone</th><th>Email</th><th>Address</th></tr></thead><tbody>{suppliers.map(row => <tr key={String(row.id)}><td><b>{canViewStatements ? <Link className="table-link" href={`/dashboard/suppliers/${String(row.id)}`}>{String(row.name)}</Link> : String(row.name)}</b></td><td>{String(row.companyName || '—')}</td><td>{String(row.phone || '—')}</td><td>{String(row.email || '—')}</td><td>{String(row.address || '—')}</td></tr>)}</tbody></table>{suppliers.length === 0 && <p className="table-empty">No suppliers yet.</p>}</div><ListPagination pathname="/dashboard/suppliers" params={params} paging={paging} label="Suppliers"/></section></div>;
}
