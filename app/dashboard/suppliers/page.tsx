import Link from 'next/link';
import { Decimal128 } from 'mongodb';
import { requireUser } from '@/lib/auth/current-user';
import { hasPermission } from '@/lib/auth/permissions';
import { money } from '@/lib/financial/decimal';
import { pagination } from '@/lib/pagination';
import { ListPagination } from '../list-pagination';
import { SupplierWorkspace } from './supplier-workspace';

export const dynamic = 'force-dynamic';

export default async function SuppliersPage({ searchParams }: { searchParams: Promise<{ page?: string; q?: string }> }) {
  const { user, database } = await requireUser();
  if (!hasPermission(user.role, 'suppliers.manage')) return <section className="offline-page"><h1>Access denied</h1><Link href="/dashboard">Back to overview</Link></section>;
  const params = await searchParams;
  const q = typeof params.q === 'string' ? params.q.trim().slice(0, 100) : '';
  const escaped = q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const active = { active: { $ne: false } };
  const filter = q ? { ...active, $or: ['name', 'companyName', 'phone', 'contact', 'email'].map(key => ({ [key]: { $regex: escaped, $options: 'i' } })) } : active;
  const suppliers = database.collection('suppliers');
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Colombo', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
  const dayStart = new Date(today + 'T00:00:00+05:30');
  const monthStart = new Date(today.slice(0, 7) + '-01T00:00:00+05:30');
  const canPay = hasPermission(user.role, 'suppliers.payment');
  const canView = hasPermission(user.role, 'accounting.read');
  const canReadMoney = canView || canPay;
  const paging = pagination(params.page, await suppliers.countDocuments(filter));
  const zero = Decimal128.fromString('0.00');
  const [rows, count, totals, balance, session] = await Promise.all([
    suppliers.find(filter, { projection: { _id: 0, id: 1, name: 1, companyName: 1, phone: 1, email: 1, address: 1, contact: 1, whatsapp: 1, terms: 1, notes: 1 }, sort: { name: 1, _id: 1 }, skip: paging.offset, limit: paging.pageSize }).toArray(),
    q ? suppliers.countDocuments(active) : Promise.resolve(paging.total),
    canReadMoney ? database.collection('purchases').aggregate([
      { $match: { occurredAt: { $gte: monthStart }, status: { $ne: 'void' }, void: { $ne: true } } },
      { $group: { _id: null, month: { $sum: '$totalAmount' }, day: { $sum: { $cond: [{ $gte: ['$occurredAt', dayStart] }, '$totalAmount', zero] } } } }
    ]).next() : Promise.resolve(null),
    canReadMoney ? database.collection('supplier_balances').aggregate([
      { $match: { balance: { $gt: zero } } }, { $group: { _id: null, total: { $sum: '$balance' } } }
    ]).next() : Promise.resolve(null),
    canPay ? database.collection('cash_sessions').findOne({ cashierUserId: user.id, status: 'open' }, { projection: { _id: 0, id: 1, registerName: 1, divisionId: 1 } }) : Promise.resolve(null)
  ]);
  const ids = rows.map(row => String(row.id));
  // Purchase dueAmount is set at receiving. Later payments and return credits are allocations.
  const open = canReadMoney && ids.length ? await database.collection('purchases').aggregate([
    { $match: { supplierId: { $in: ids }, dueAmount: { $gt: zero }, status: { $ne: 'void' }, void: { $ne: true } } },
    { $lookup: { from: 'supplier_payment_allocations', localField: 'id', foreignField: 'purchaseId',
      pipeline: [{ $group: { _id: null, amount: { $sum: '$amount' } } }], as: 'paid' } },
    { $project: { supplierId: 1, divisionId: 1, open: { $max: [zero, { $subtract: ['$dueAmount', { $ifNull: [{ $arrayElemAt: ['$paid.amount', 0] }, zero] }] }] } } },
    { $group: { _id: { supplierId: '$supplierId', divisionId: '$divisionId' }, amount: { $sum: '$open' } } }
  ]).toArray() : [];
  const bySupplier = new Map<string, Array<{ id: string; amount: string }>>();
  for (const entry of open) if (money(String(entry.amount)).gt(0)) {
    const supplierId = String(entry._id.supplierId);
    const current = bySupplier.get(supplierId) || [];
    current.push({ id: String(entry._id.divisionId), amount: money(String(entry.amount)).toFixed(2) });
    bySupplier.set(supplierId, current);
  }
  const safeRows = rows.map(row => {
    const dues = bySupplier.get(String(row.id)) || [];
    return { id: String(row.id), name: String(row.name || ''), companyName: String(row.companyName || ''), phone: String(row.phone || ''), email: String(row.email || ''), contact: String(row.contact || ''), whatsapp: String(row.whatsapp || ''), terms: String(row.terms || ''), notes: String(row.notes || ''), address: String(row.address || ''), dues, balance: dues.reduce((sum, due) => sum.plus(due.amount), money('0')).toFixed(2) };
  });
  const amount = (v: unknown) => 'LKR ' + money(String(v ?? '0')).toFixed(2);
  const metrics = [{ label: 'Suppliers', value: count }, ...(canReadMoney ? [
    { label: 'Purchases today', value: amount(totals?.day) }, { label: 'Purchases this month', value: amount(totals?.month) }, { label: 'Outstanding balances', value: amount(balance?.total) }
  ] : [])];
  const cashSession = session ? { id: String(session.id), divisionId: String(session.divisionId), registerName: String(session.registerName || 'cash') } : null;
  return <div className="dashboard-shell"><section className="dashboard-main">
    <SupplierWorkspace rows={safeRows} metrics={metrics} q={q} canView={canView} canPay={canPay} canReadMoney={canReadMoney} userId={user.id} cashSession={cashSession}/>
    <ListPagination pathname="/dashboard/suppliers" params={params} paging={paging} label="Suppliers"/>
  </section></div>;
}
