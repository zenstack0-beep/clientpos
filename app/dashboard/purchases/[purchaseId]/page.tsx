import Link from 'next/link';
import { notFound } from 'next/navigation';
import Decimal from 'decimal.js';
import { ChevronLeft } from 'lucide-react';
import { requireUser } from '@/lib/auth/current-user';
import { hasPermission } from '@/lib/auth/permissions';
import { PurchaseReturnForm } from './return-form';
import { PrintButton } from '../../sales/print-button';

export const dynamic = 'force-dynamic';

type PurchaseLine = { productId: string; name: string; sku: string; unitId: string; quantity: { toString(): string }; purchaseUnitCost: { toString(): string }; landedUnitCost: { toString(): string }; totalCost: { toString(): string } };
type PurchaseDocument = { id: string; purchaseNumber: string; supplierInvoiceNumber: string; supplierId: string; supplierName: string; divisionId: string; locationId: string; items: PurchaseLine[]; totalAmount: { toString(): string }; paidAmount: { toString(): string }; dueAmount: { toString(): string }; payments: Array<{ method: string; amount: { toString(): string }; status?: string }>; occurredAt: Date; createdAt: Date; notes?: string };

export default async function PurchaseInvoicePage({ params }: { params: Promise<{ purchaseId: string }> }) {
  const { purchaseId } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(purchaseId)) notFound();
  const { user, database } = await requireUser();
  if (!hasPermission(user.role, 'purchases.manage')) notFound();
  const purchase = await database.collection<PurchaseDocument>('purchases').findOne({ id: purchaseId }, { projection: { _id: 0 } });
  if (!purchase) notFound();
  const business = await database.collection<{ _id: string; name: string }>('business_config').findOne({ _id: 'main' }, { projection: { name: 1 } });
  const [returns, allocations, catalog, activeCashSession] = await Promise.all([
    database.collection('purchase_returns').find({ purchaseId }, { projection: { _id: 0, id: 1, returnNumber: 1, refundMethod: 1, refundStatus: 1, refundAmount: 1, lines: 1, occurredAt: 1 }, sort: { occurredAt: -1 }, limit: 200 }).toArray(),
    database.collection<{ amount: { toString(): string } }>('supplier_payment_allocations').find({ purchaseId }, { projection: { _id: 0, amount: 1 } }).toArray(),
    database.collection<{ _id: string; units: Array<{ id: string; precision: number }> }>('catalog_config').findOne({ _id: 'main' }, { projection: { units: 1 } }),
    database.collection<{ id: string; divisionId: string }>('cash_sessions').findOne({ cashierUserId: user.id, status: 'open' }, { projection: { _id: 0, id: 1, divisionId: 1 } })
  ]);
  const allocated = allocations.reduce((sum, row) => sum.plus(row.amount.toString()), new Decimal(0));
  const openPayable = Decimal.max(0, new Decimal(purchase.dueAmount.toString()).minus(allocated)).toFixed(2);
  const returnedByLine = new Map<number, Decimal>(), returnedByMethod = new Map<string, Decimal>();
  for (const returned of returns) {
    for (const line of returned.lines as Array<{ lineIndex: number; quantity: { toString(): string } }>) returnedByLine.set(line.lineIndex, (returnedByLine.get(line.lineIndex) || new Decimal(0)).plus(line.quantity.toString()));
    const method = String(returned.refundMethod);
    returnedByMethod.set(method, (returnedByMethod.get(method) || new Decimal(0)).plus(String(returned.refundAmount)));
  }
  const returnLines = purchase.items.map((item, lineIndex) => ({
    lineIndex, name: String(item.name), sku: String(item.sku || ''), receivedQuantity: String(item.quantity), precision: catalog?.units.find(unit => unit.id === String(item.unitId))?.precision ?? 3,
    returnedQuantity: (returnedByLine.get(lineIndex) || new Decimal(0)).toFixed(3), totalCost: String(item.totalCost)
  }));
  const tenderTotals = new Map<'cash' | 'bank_transfer', Decimal>([['cash', new Decimal(0)], ['bank_transfer', new Decimal(0)]]);
  for (const payment of purchase.payments) if (payment.method === 'cash' || payment.method === 'bank_transfer') tenderTotals.set(payment.method, (tenderTotals.get(payment.method) || new Decimal(0)).plus(payment.amount.toString()));
  const tenders = [...tenderTotals.entries()].map(([method, amount]) => ({ method, available: Decimal.max(0, amount.minus(returnedByMethod.get(method) || 0)).toFixed(2) }));
  const items = purchase.items.map(item => ({ name: String(item.name), sku: String(item.sku || ''), quantity: String(item.quantity), purchaseUnitCost: String(item.purchaseUnitCost), landedUnitCost: String(item.landedUnitCost), totalCost: String(item.totalCost) }));

  return <main className="dashboard-shell invoice-shell"><aside className="dashboard-side no-print"><Link className="brand" href="/dashboard"><span className="brand-mark">BW</span><span><b>Blue Water</b><small>AQUARIUM</small></span></Link><p className="side-label">WORKSPACE</p><nav><Link className="side-link" href="/dashboard">Overview</Link><Link className="side-link" href="/dashboard/pos">Shop POS</Link><Link className="side-link" href="/dashboard/purchases">Purchases</Link><Link className="side-link" href="/dashboard/suppliers">Suppliers</Link></nav><span className="side-spacer"/><p className="side-label">LKR · ASIA/COLOMBO</p></aside>
    <section className="dashboard-main invoice-page"><div className="invoice-actions no-print"><Link className="page-back-link" href="/dashboard/purchases"><ChevronLeft size={15}/> Purchases</Link><PrintButton/></div><article className="invoice-paper"><header className="invoice-heading"><div><p className="eyebrow">SUPPLIER INVOICE · GOODS RECEIVED</p><h1>{business?.name || 'Blue Water Aquarium'}</h1><p>Purchase {purchase.purchaseNumber}</p></div><div className="invoice-status">{openPayable === '0.00' ? 'SETTLED' : 'PAYABLE'}</div></header><div className="invoice-meta"><div><span>Supplier</span><b>{purchase.supplierName}</b></div><div><span>Supplier invoice</span><b>{purchase.supplierInvoiceNumber}</b></div><div><span>Received</span><b>{new Date(purchase.occurredAt).toLocaleString('en-LK', { timeZone: 'Asia/Colombo' })}</b></div><div><span>Location</span><b>{purchase.locationId.replaceAll('-', ' ')}</b></div></div><div className="table-wrap invoice-table"><table><thead><tr><th>Item</th><th>SKU</th><th>Qty</th><th>Purchase cost</th><th>Landed cost</th><th>Amount</th></tr></thead><tbody>{items.map((item, index) => <tr key={`${purchase.id}-${index}`}><td><b>{item.name}</b></td><td>{item.sku}</td><td>{item.quantity}</td><td>LKR {item.purchaseUnitCost}</td><td>LKR {item.landedUnitCost}</td><td>LKR {item.totalCost}</td></tr>)}</tbody></table></div><div className="invoice-totals"><div><span>Total received</span><b>LKR {purchase.totalAmount.toString()}</b></div><div><span>Paid at receiving</span><b>LKR {purchase.paidAmount.toString()}</b></div><div className="invoice-total"><span>Open supplier payable after payments and credits</span><b>LKR {openPayable}</b></div></div><section className="invoice-payment"><h2>Payments</h2>{purchase.payments.map((payment, index) => <p key={`${payment.method}-${index}`}><span>{payment.method.replaceAll('_', ' ')} · {payment.status || 'recorded'}</span><b>LKR {payment.amount.toString()}</b></p>)}</section>{returns.length > 0 && <section className="invoice-payment"><h2>Returns</h2>{returns.map(row => <p key={String(row.id)}><span>{String(row.returnNumber)} · {String(row.refundMethod).replaceAll('_', ' ')} · {String(row.refundStatus || 'recorded')}</span><b>LKR {String(row.refundAmount)}</b></p>)}</section>}{purchase.notes && <p className="invoice-notes">{purchase.notes}</p>}<footer className="invoice-footer">Purchase and inventory record · {purchase.purchaseNumber}</footer></article><PurchaseReturnForm purchaseId={purchase.id} divisionId={purchase.divisionId} userId={user.id} lines={returnLines} tenders={tenders} activeCashSession={activeCashSession ? { id: String(activeCashSession.id), divisionId: String(activeCashSession.divisionId) } : undefined}/></section></main>;
}
