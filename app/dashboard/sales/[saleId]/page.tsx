import Link from 'next/link';
import { notFound } from 'next/navigation';
import { ChevronLeft } from 'lucide-react';
import { requireUser } from '@/lib/auth/current-user';
import { hasPermission } from '@/lib/auth/permissions';
import { PrintButton } from '../print-button';
import Decimal from 'decimal.js';
import { SaleReturnForm } from './return-form';

export const dynamic = 'force-dynamic';

type SaleDocument = {
  id: string; invoiceNumber: string; divisionId: string; locationId: string; customerName: string; customerId?: string | null; items: Array<Record<string, unknown>>;
  subtotalAmount: { toString(): string }; discountAmount: { toString(): string }; totalAmount: { toString(): string };
  paidAmount: { toString(): string }; dueAmount: { toString(): string }; payments: Array<{ method: string; amount: { toString(): string }; status: string }>;
  occurredAt: Date; createdAt: Date; createdByUserId: string; notes: string;
};

export default async function SaleInvoicePage({ params }: { params: Promise<{ saleId: string }> }) {
  const { saleId } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(saleId)) notFound();
  const { user, database } = await requireUser();
  const canReadAll = hasPermission(user.role, 'sales.read.all');
  if (!canReadAll && !hasPermission(user.role, 'sales.read.own')) notFound();
  const filter = canReadAll ? { id: saleId } : { id: saleId, createdByUserId: user.id };
  const sale = await database.collection<SaleDocument>('sales').findOne(filter, { projection: { _id: 0 } });
  if (!sale) notFound();
  const business = await database.collection<{ _id: string; name: string }>('business_config').findOne({ _id: 'main' }, { projection: { name: 1 } });
  const [returns, allocations, catalog, cashSession] = await Promise.all([
    database.collection('sale_returns').find({ saleId }, { projection: { _id: 0, id: 1, returnNumber: 1, refundMethod: 1, refundAmount: 1, refundStatus: 1, lines: 1, occurredAt: 1 }, sort: { occurredAt: -1 }, limit: 200 }).toArray(),
    database.collection<{ amount: { toString(): string } }>('payment_allocations').find({ saleId }, { projection: { _id: 0, amount: 1 } }).toArray(),
    database.collection<{ _id: string; units: Array<{ id: string; precision: number }> }>('catalog_config').findOne({ _id: 'main' }, { projection: { units: 1 } }),
    hasPermission(user.role, 'sales.create') ? database.collection<{ id: string; divisionId: string; registerName: string }>('cash_sessions').findOne({ cashierUserId: user.id, divisionId: sale.divisionId, status: 'open' }, { projection: { _id: 0, id: 1, divisionId: 1, registerName: 1 } }) : Promise.resolve(null)
  ]);
  const allocated = allocations.reduce((sum, row) => sum.plus(row.amount.toString()), new Decimal(0));
  const outstanding = Decimal.max(0, new Decimal(sale.dueAmount.toString()).minus(allocated)).toFixed(2);
  const returnedByLine = new Map<number, Decimal>();
  for (const returned of returns) for (const line of (returned.lines as Array<{ lineIndex: number; quantity: { toString(): string } }>)) {
    returnedByLine.set(line.lineIndex, (returnedByLine.get(line.lineIndex) || new Decimal(0)).plus(line.quantity.toString()));
  }
  const returnedByMethod = new Map<string, Decimal>();
  for (const returned of returns) {
    const method = String(returned.refundMethod);
    returnedByMethod.set(method, (returnedByMethod.get(method) || new Decimal(0)).plus(String(returned.refundAmount)));
  }
  const returnLines = sale.items.map((item, lineIndex) => ({
    lineIndex, name: String(item.name), sku: String(item.sku || ''), soldQuantity: String(item.quantity), precision: catalog?.units.find(unit => unit.id === String(item.unitId))?.precision ?? 3,
    returnedQuantity: (returnedByLine.get(lineIndex) || new Decimal(0)).toFixed(3), netAmount: String(item.netAmount)
  }));
  const tenders = sale.payments.filter(payment => ['cash', 'card', 'bank_transfer'].includes(payment.method)).map(payment => ({
    method: payment.method as 'cash' | 'card' | 'bank_transfer', available: Decimal.max(0, new Decimal(payment.amount.toString()).minus(returnedByMethod.get(payment.method) || 0)).toFixed(2)
  }));
  const safeCashSession = cashSession ? { id: String(cashSession.id), divisionId: String(cashSession.divisionId), registerName: String(cashSession.registerName) } : null;
  const items = sale.items.map(item => ({
    name: String(item.name), sku: String(item.sku || ''), quantity: String(item.quantity), unitPrice: String(item.unitPrice),
    discountAmount: String(item.discountAmount), netAmount: String(item.netAmount)
  }));
  return <main className="dashboard-shell invoice-shell"><aside className="dashboard-side no-print"><Link className="brand" href="/dashboard"><span className="brand-mark">BW</span><span><b>Blue Water</b><small>AQUARIUM</small></span></Link><p className="side-label">WORKSPACE</p><nav><Link className="side-link" href="/dashboard">Overview</Link><Link className="side-link" href="/dashboard/pos">Shop POS</Link><Link className="side-link active" href="/dashboard/sales">Sales history</Link></nav><span className="side-spacer"/><p className="side-label">LKR · ASIA/COLOMBO</p></aside><section className="dashboard-main invoice-page"><div className="invoice-actions no-print"><Link className="page-back-link" href="/dashboard/sales"><ChevronLeft size={15}/> Sales history</Link><PrintButton/></div><article className="invoice-paper"><header className="invoice-heading"><div><p className="eyebrow">AQUARIUM SHOP</p><h1>{business?.name || 'Blue Water Aquarium'}</h1><p>Sales invoice · {sale.invoiceNumber}</p></div><div className="invoice-status">{outstanding === '0.00' ? 'PAID' : 'BALANCE DUE'}</div></header><div className="invoice-meta"><div><span>Customer</span><b>{sale.customerName}</b></div><div><span>Invoice date</span><b>{new Date(sale.occurredAt).toLocaleString('en-LK', { timeZone: 'Asia/Colombo' })}</b></div><div><span>Location</span><b>{sale.locationId.replaceAll('-', ' ')}</b></div><div><span>Invoice</span><b>{sale.invoiceNumber}</b></div></div><div className="table-wrap invoice-table"><table><thead><tr><th>Item</th><th>SKU</th><th>Qty</th><th>Unit price</th><th>Discount</th><th>Amount</th></tr></thead><tbody>{items.map((item, index) => <tr key={`${sale.id}-${index}`}><td><b>{item.name}</b></td><td>{item.sku}</td><td>{item.quantity}</td><td>LKR {item.unitPrice}</td><td>LKR {item.discountAmount}</td><td>LKR {item.netAmount}</td></tr>)}</tbody></table></div><div className="invoice-totals"><div><span>Subtotal</span><b>LKR {sale.subtotalAmount.toString()}</b></div><div><span>Invoice discount</span><b>LKR {sale.discountAmount.toString()}</b></div><div className="invoice-total"><span>Total</span><b>LKR {sale.totalAmount.toString()}</b></div><div><span>Paid at sale</span><b>LKR {sale.paidAmount.toString()}</b></div><div><span>Outstanding after receipts and credits</span><b>LKR {outstanding}</b></div></div><section className="invoice-payment"><h2>Payments</h2>{sale.payments.map((payment, index) => <p key={`${payment.method}-${index}`}><span>{payment.method.replaceAll('_', ' ')} · {payment.status}</span><b>LKR {payment.amount.toString()}</b></p>)}</section>{returns.length > 0 && <section className="invoice-payment"><h2>Returns</h2>{returns.map(row => <p key={String(row.id)}><span>{String(row.returnNumber)} · {String(row.refundMethod).replaceAll('_', ' ')} · {String(row.refundStatus)}</span><b>LKR {String(row.refundAmount)}</b></p>)}</section>}{sale.notes && <p className="invoice-notes">{sale.notes}</p>}<footer className="invoice-footer">Thank you for choosing Blue Water Aquarium.</footer></article>{hasPermission(user.role, 'sales.refund') && <SaleReturnForm saleId={sale.id} divisionId={sale.divisionId} customerId={typeof sale.customerId === 'string' ? sale.customerId : undefined} userId={user.id} lines={returnLines} tenders={tenders} cashSession={safeCashSession}/>}</section></main>;
}
