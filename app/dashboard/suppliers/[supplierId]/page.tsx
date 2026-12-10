import Link from 'next/link';
import { notFound } from 'next/navigation';
import { ChevronLeft, Truck } from 'lucide-react';
import { requireUser } from '@/lib/auth/current-user';
import { hasPermission } from '@/lib/auth/permissions';
import { decimal, money } from '@/lib/financial/decimal';
import { readSupplierStatement } from '@/modules/accounting/statement-reader';
import { AccountStatement } from '../../account-statement';

export const dynamic = 'force-dynamic';

export default async function SupplierStatementPage({ params }: { params: Promise<{ supplierId: string }> }) {
  const { supplierId } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(supplierId)) notFound();
  const { user, database } = await requireUser();
  if (!hasPermission(user.role, 'suppliers.manage') || !hasPermission(user.role, 'accounting.read')) notFound();
  const supplier = await database.collection<{ id: string; name: string; companyName?: string; phone?: string; active: boolean }>('suppliers').findOne({ id: supplierId }, { projection: { _id: 0, id: 1, name: 1, companyName: 1, phone: 1, active: 1 } });
  if (!supplier) notFound();
  const { currentPayable, currentAdvance, statement } = await readSupplierStatement(database, supplierId);
  const totals = statement.rows.reduce((result, row) => ({
    increases: result.increases.plus(row.increaseAmount), decreases: result.decreases.plus(row.decreaseAmount)
  }), { increases: decimal('0'), decreases: decimal('0') });

  return <main className="dashboard-shell"><aside className="dashboard-side"><Link className="brand" href="/dashboard"><span className="brand-mark">BW</span><span><b>Blue Water</b><small>AQUARIUM</small></span></Link><p className="side-label">WORKSPACE</p><nav><Link className="side-link" href="/dashboard">Overview</Link><Link className="side-link" href="/dashboard/pos">Shop POS</Link><Link className="side-link" href="/dashboard/sales">Sales history</Link><Link className="side-link" href="/dashboard/inventory">Inventory</Link><Link className="side-link" href="/dashboard/products">Products</Link><Link className="side-link" href="/dashboard/customers">Customers</Link><Link className="side-link active" href="/dashboard/suppliers">Suppliers</Link><Link className="side-link" href="/dashboard/purchases">Purchases</Link></nav><span className="side-spacer"/><p className="side-label">LKR · ASIA/COLOMBO</p></aside>
    <section className="dashboard-main"><div className="page-back"><Link href="/dashboard/suppliers"><ChevronLeft size={15}/> Suppliers</Link></div><header className="dashboard-top"><h1>Supplier statement</h1><span className="user-chip">{user.name}</span></header><div className="module-intro"><div className="module-icon"><Truck size={20}/></div><div><p className="eyebrow">SUPPLIER ACCOUNT</p><h2>{supplier.name}</h2><p>{supplier.companyName || supplier.phone || 'Supplier ledger'}{supplier.active ? '' : ' · Inactive account'}</p></div></div>
      <div className="inventory-summary account-summary"><div><span>Open payable</span><b>LKR {currentPayable}</b></div><div><span>Supplier advance</span><b>LKR {currentAdvance}</b></div></div>
      <AccountStatement kind="supplier" name={supplier.name} openingBalance={statement.openingBalance} closingBalance={statement.closingBalance} increases={money(totals.increases).toFixed(2)} decreases={money(totals.decreases).toFixed(2)} rows={statement.rows}/>
    </section></main>;
}
