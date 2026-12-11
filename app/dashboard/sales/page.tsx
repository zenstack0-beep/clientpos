import Link from 'next/link';
import { ChevronLeft, ReceiptText } from 'lucide-react';
import { requireUser } from '@/lib/auth/current-user';
import { hasPermission } from '@/lib/auth/permissions';
import { decimal } from '@/lib/financial/decimal';
import Decimal from 'decimal.js';

export const dynamic = 'force-dynamic';

export default async function SalesPage() {
  const { user, database } = await requireUser();
  const canReadAll = hasPermission(user.role, 'sales.read.all');
  if (!canReadAll && !hasPermission(user.role, 'sales.read.own')) return <main className="offline-page"><h1>Access denied</h1><p>Your role cannot view sales.</p><Link href="/dashboard">Back to overview</Link></main>;
  const filter = canReadAll ? {} : { createdByUserId: user.id };
  const sales = await database.collection('sales').find(filter, { projection: { _id: 0, id: 1, invoiceNumber: 1, customerName: 1, totalAmount: 1, paidAmount: 1, dueAmount: 1, divisionId: 1, occurredAt: 1 }, sort: { createdAt: -1 }, limit: 200 }).toArray();
  const allocations = sales.length ? await database.collection<{ saleId: string; amount: { toString(): string } }>('payment_allocations').find({ saleId: { $in: sales.map(row => String(row.id)) } }, { projection: { _id: 0, saleId: 1, amount: 1 } }).toArray() : [];
  const allocatedBySale = new Map<string, string>();
  for (const allocation of allocations) allocatedBySale.set(allocation.saleId, decimal(allocatedBySale.get(allocation.saleId) || '0').plus(allocation.amount.toString()).toFixed(2));
  return <main className="dashboard-shell"><aside className="dashboard-side"><Link className="brand" href="/dashboard"><span className="brand-mark">BW</span><span><b>Blue Water</b><small>AQUARIUM</small></span></Link><p className="side-label">WORKSPACE</p><nav><Link className="side-link" href="/dashboard">Overview</Link><Link className="side-link" href="/dashboard/pos">Shop POS</Link><Link className="side-link active" href="/dashboard/sales">Sales history</Link><Link className="side-link" href="/dashboard/products">Products</Link><Link className="side-link" href="/dashboard/customers">Customers</Link><Link className="side-link" href="/dashboard/suppliers">Suppliers</Link><Link className="side-link" href="/dashboard/purchases">Purchases</Link></nav><span className="side-spacer"/><p className="side-label">LKR · ASIA/COLOMBO</p></aside><section className="dashboard-main"><div className="page-back"><Link href="/dashboard"><ChevronLeft size={15}/> Overview</Link></div><header className="dashboard-top"><h1>Sales history</h1><span className="user-chip">{user.name}</span></header><div className="module-intro"><div className="module-icon"><ReceiptText size={20}/></div><div><p className="eyebrow">POSTED SHOP INVOICES</p><h2>Sales</h2><p>Sales remain immutable after posting. Corrections use a separate auditable return record.</p></div></div><div className="table-wrap"><table><thead><tr><th>Invoice</th><th>Customer</th><th>Date</th><th>Total</th><th>Paid at sale</th><th>Balance</th></tr></thead><tbody>{sales.map(row => <tr key={String(row.id)}><td><Link className="table-link" href={`/dashboard/sales/${String(row.id)}`}><b>{String(row.invoiceNumber)}</b></Link></td><td>{String(row.customerName)}</td><td>{row.occurredAt ? new Date(String(row.occurredAt)).toLocaleDateString('en-LK') : ''}</td><td>LKR {String(row.totalAmount)}</td><td>LKR {String(row.paidAmount)}</td><td>LKR {Decimal.max(0, decimal(String(row.dueAmount)).minus(allocatedBySale.get(String(row.id)) || '0')).toFixed(2)}</td></tr>)}</tbody></table>{sales.length === 0 && <p className="table-empty">No sales have been posted yet.</p>}</div><p className="sales-footer"><Link href="/dashboard/pos">Create a sale</Link></p></section></main>;
}
