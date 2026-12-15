import Link from 'next/link';
import { ChevronLeft, UsersRound } from 'lucide-react';
import { requireUser } from '@/lib/auth/current-user';
import { canManageCustomerAccounts } from '@/lib/validation/customer';
import { decimal } from '@/lib/financial/decimal';
import { hasPermission } from '@/lib/auth/permissions';
import { CustomerForm } from './customer-form';
import { CustomerTable, type CustomerRow } from './customer-table';
import { PaymentForm } from '../payments/payment-form';

import { pagination } from '@/lib/pagination';
import { ListPagination } from '../list-pagination';

export const dynamic = 'force-dynamic';

export default async function CustomersPage({ searchParams }: { searchParams: Promise<{ page?: string; status?: string }> }) {
  const { user, database } = await requireUser();
  if (!hasPermission(user.role, 'customers.read')) return <section className="offline-page"><h1>Access denied</h1><p>Your role cannot view customer accounts.</p><Link href="/dashboard">Back to overview</Link></section>;
  const params = await searchParams;
  const records = database.collection('customers');
  const archived = params.status === 'archived';
  const directoryFilter = { active: !archived };
  const canPay = hasPermission(user.role, 'customers.payment');
  const paging = pagination(params.page, await records.countDocuments(directoryFilter));
  const [customers, paymentOptions, balances, cashSession] = await Promise.all([
    records.find(directoryFilter, { projection: { _id: 0 }, sort: { name: 1, _id: 1 }, skip: paging.offset, limit: paging.pageSize }).toArray(),
    canPay ? records.find({}, { projection: { _id: 0, id: 1, name: 1, active: 1 }, sort: { name: 1, _id: 1 } }).toArray() : Promise.resolve([]),
    hasPermission(user.role, 'customers.payment') ? database.collection('customer_balances').find({}, { projection: { _id: 0, customerId: 1, balance: 1, advance: 1 } }).toArray() : Promise.resolve([]),
    hasPermission(user.role, 'sales.create') ? database.collection('cash_sessions').findOne({ cashierUserId: user.id, status: 'open' }, { projection: { _id: 0, id: 1, registerName: 1, divisionId: 1 } }) : Promise.resolve(null)
  ]);
  const serverRows: CustomerRow[] = customers.map(row => ({
    id: String(row.id), name: String(row.name), phone: String(row.phone || ''), email: String(row.email || ''),
    type: String(row.type || 'retail'), creditLimit: String(row.creditLimit || '0.00'), address: String(row.address || ''),
    active: row.active === true, revision: Number(row.revision || 0)
  }));
  const balanceByCustomer = new Map(balances.map(row => [String(row.customerId), String(row.balance || '0.00')]));
  const paymentParties = paymentOptions.filter(row => row.active === true || decimal(balanceByCustomer.get(String(row.id)) || '0').gt(0)).map(row => ({ id: String(row.id), name: String(row.name) + (row.active === true ? '' : ' (archived)'), balance: balanceByCustomer.get(String(row.id)) || '0.00' }));
  const safeCashSession = cashSession ? { id: String(cashSession.id), registerName: String(cashSession.registerName), divisionId: String(cashSession.divisionId) } : null;
  return <div className="dashboard-shell"><section className="dashboard-main"><div className="page-back"><Link href="/dashboard"><ChevronLeft size={15}/> Overview</Link></div><header className="dashboard-top"><h1>Customer accounts</h1><span className="user-chip">{user.name}</span></header><div className="module-intro"><div className="module-icon"><UsersRound size={20}/></div><div><p className="eyebrow">CENTRAL CUSTOMER LEDGER</p><h2>Customers</h2><p>Shared customer records for shop, farm and service transactions.</p></div></div>{hasPermission(user.role, 'customers.manage') && <CustomerForm userId={user.id}/>}<PaymentForm kind="customer" parties={paymentParties} userId={user.id} canPay={canPay} cashSession={safeCashSession}/><nav aria-label="Customer status" className="filter-actions"><Link className="outline-button" aria-current={!archived ? 'page' : undefined} href="/dashboard/customers">Active customers</Link><Link className="outline-button" aria-current={archived ? 'page' : undefined} href="/dashboard/customers?status=archived">Archived customers</Link></nav><CustomerTable key={`${archived}:${paging.page}`} canEdit={canManageCustomerAccounts(user.role)} includePending={!archived && paging.page === 1} serverRows={serverRows} canViewStatements={hasPermission(user.role, 'accounting.read')} userId={user.id} role={user.role}/><ListPagination pathname="/dashboard/customers" params={params} paging={paging} label="Customers"/></section></div>;
}
