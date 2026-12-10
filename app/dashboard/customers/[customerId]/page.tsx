import Link from 'next/link';
import { notFound } from 'next/navigation';
import { ChevronLeft, UsersRound } from 'lucide-react';
import { requireUser } from '@/lib/auth/current-user';
import { hasPermission } from '@/lib/auth/permissions';
import { decimal, money } from '@/lib/financial/decimal';
import { readCustomerStatement } from '@/modules/accounting/statement-reader';
import { AccountStatement } from '../../account-statement';

export const dynamic = 'force-dynamic';

export default async function CustomerStatementPage({ params }: { params: Promise<{ customerId: string }> }) {
  const { customerId } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(customerId)) notFound();
  const { user, database } = await requireUser();
  if (!hasPermission(user.role, 'customers.read') || !hasPermission(user.role, 'accounting.read')) notFound();
  const customer = await database.collection<{ id: string; name: string; phone?: string; email?: string; active: boolean }>('customers').findOne({ id: customerId }, { projection: { _id: 0, id: 1, name: 1, phone: 1, email: 1, active: 1 } });
  if (!customer) notFound();
  const { currentReceivable, currentAdvance, statement } = await readCustomerStatement(database, customerId);
  const totals = statement.rows.reduce((result, row) => ({
    increases: result.increases.plus(row.increaseAmount), decreases: result.decreases.plus(row.decreaseAmount)
  }), { increases: decimal('0'), decreases: decimal('0') });

  return <main className="dashboard-shell"><aside className="dashboard-side"><Link className="brand" href="/dashboard"><span className="brand-mark">BW</span><span><b>Blue Water</b><small>AQUARIUM</small></span></Link><p className="side-label">WORKSPACE</p><nav><Link className="side-link" href="/dashboard">Overview</Link><Link className="side-link" href="/dashboard/pos">Shop POS</Link><Link className="side-link" href="/dashboard/sales">Sales history</Link><Link className="side-link" href="/dashboard/inventory">Inventory</Link><Link className="side-link" href="/dashboard/products">Products</Link><Link className="side-link active" href="/dashboard/customers">Customers</Link><Link className="side-link" href="/dashboard/suppliers">Suppliers</Link><Link className="side-link" href="/dashboard/purchases">Purchases</Link></nav><span className="side-spacer"/><p className="side-label">LKR · ASIA/COLOMBO</p></aside>
    <section className="dashboard-main"><div className="page-back"><Link href="/dashboard/customers"><ChevronLeft size={15}/> Customers</Link></div><header className="dashboard-top"><h1>Customer statement</h1><span className="user-chip">{user.name}</span></header><div className="module-intro"><div className="module-icon"><UsersRound size={20}/></div><div><p className="eyebrow">CUSTOMER ACCOUNT</p><h2>{customer.name}</h2><p>{customer.phone || customer.email || 'Customer ledger'}{customer.active ? '' : ' · Inactive account'}</p></div></div>
      <div className="inventory-summary account-summary"><div><span>Open receivable</span><b>LKR {currentReceivable}</b></div><div><span>Customer advance</span><b>LKR {currentAdvance}</b></div></div>
      <AccountStatement kind="customer" name={customer.name} openingBalance={statement.openingBalance} closingBalance={statement.closingBalance} increases={money(totals.increases).toFixed(2)} decreases={money(totals.decreases).toFixed(2)} rows={statement.rows}/>
    </section></main>;
}
