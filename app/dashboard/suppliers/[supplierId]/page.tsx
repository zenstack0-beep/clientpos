import Link from 'next/link';
import { notFound } from 'next/navigation';
import { ChevronLeft, Truck } from 'lucide-react';
import { requireUser } from '@/lib/auth/current-user';
import { hasPermission } from '@/lib/auth/permissions';
import { decimal, money } from '@/lib/financial/decimal';
import { readSupplierStatement } from '@/modules/accounting/statement-reader';
import { AccountStatement } from '../../account-statement';

import { pagination } from '@/lib/pagination';
import { ListPagination } from '../../list-pagination';

export const dynamic = 'force-dynamic';

export default async function SupplierStatementPage({ params, searchParams }: { params: Promise<{ supplierId: string }>; searchParams: Promise<{ page?: string }> }) {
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

  const query = await searchParams;
  const paging = pagination(query.page, statement.rows.length);
  const rows = statement.rows.slice(paging.offset, paging.offset + paging.pageSize);
  const tableOpeningBalance = statement.rows[paging.offset - 1]?.balance || statement.openingBalance;
  const tableClosingBalance = rows.at(-1)?.balance || statement.closingBalance;

  return <div className="dashboard-shell">
    <section className="dashboard-main"><div className="page-back"><Link href="/dashboard/suppliers"><ChevronLeft size={15}/> Suppliers</Link></div><header className="dashboard-top"><h1>Supplier statement</h1><span className="user-chip">{user.name}</span></header><div className="module-intro"><div className="module-icon"><Truck size={20}/></div><div><p className="eyebrow">SUPPLIER ACCOUNT</p><h2>{supplier.name}</h2><p>{supplier.companyName || supplier.phone || 'Supplier ledger'}{supplier.active ? '' : ' · Inactive account'}</p></div></div>
      <div className="inventory-summary account-summary"><div><span>Open payable</span><b>LKR {currentPayable}</b></div><div><span>Supplier advance</span><b>LKR {currentAdvance}</b></div></div>
      <AccountStatement kind="supplier" name={supplier.name} openingBalance={statement.openingBalance} closingBalance={statement.closingBalance} increases={money(totals.increases).toFixed(2)} decreases={money(totals.decreases).toFixed(2)} rows={rows} tableOpeningBalance={tableOpeningBalance} tableClosingBalance={tableClosingBalance}/>
      <ListPagination pathname={`/dashboard/suppliers/${supplierId}`} params={query} paging={paging} label="Statement activity"/>
    </section></div>;
}
