import Link from 'next/link';
import Image from 'next/image';
import { notFound } from 'next/navigation';
import { ChevronLeft } from 'lucide-react';
import { requireUser } from '@/lib/auth/current-user';
import { hasPermission } from '@/lib/auth/permissions';
import { PrintButton } from '../print-button';
import Decimal from 'decimal.js';
import { SaleReturnForm } from './return-form';
import { invoicePaymentLabel } from '@/modules/shop/invoice-math';
import { defaultBusinessSettings, invoicePaperWidth, readBusinessSettings } from '@/lib/settings/business-settings';
import type { CSSProperties } from 'react';

export const dynamic = 'force-dynamic';

type SaleDocument = {
  id: string; invoiceNumber: string; divisionId: string; locationId: string; customerName: string; customerId?: string | null; items: Array<Record<string, unknown>>;
  subtotalAmount: { toString(): string }; discountAmount: { toString(): string }; totalAmount: { toString(): string };
  paidAmount: { toString(): string }; dueAmount: { toString(): string }; payments: Array<{ method: string; amount: { toString(): string }; status: string }>;
  occurredAt: Date; createdAt: Date; createdByUserId: string; notes: string; serviceJobId?: string; serviceJobNumber?: string; serviceSite?: string;
};

export default async function SaleInvoicePage({ params }: { params: Promise<{ saleId: string }> }) {
  const { saleId } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(saleId)) notFound();
  const { user, database } = await requireUser();
  const canReadAll = hasPermission(user.role, 'sales.read.all') || hasPermission(user.role, 'accounting.read');
  if (!canReadAll && !hasPermission(user.role, 'sales.read.own')) notFound();
  const filter = canReadAll ? { id: saleId } : { id: saleId, createdByUserId: user.id };
  const sale = await database.collection<SaleDocument>('sales').findOne(filter, { projection: { _id: 0 } });
  if (!sale) notFound();
  const business = await database.collection<{ _id: string; name?: string; settings?: unknown }>('business_config').findOne({ _id: 'main' }, { projection: { name: 1, settings: 1 } });
  const settings = business?.settings ? readBusinessSettings(business.settings) : defaultBusinessSettings;
  const [returns, allocations, catalog, cashSession] = await Promise.all([
    database.collection('sale_returns').find({ saleId }, { projection: { _id: 0, id: 1, returnNumber: 1, refundMethod: 1, refundAmount: 1, refundStatus: 1, lines: 1, occurredAt: 1 }, sort: { occurredAt: -1 }, limit: 200 }).toArray(),
    database.collection<{ amount: { toString(): string }; paymentId?: string }>('payment_allocations').find({ saleId }, { projection: { _id: 0, amount: 1, paymentId: 1 } }).toArray(),
    database.collection<{ _id: string; units: Array<{ id: string; precision: number }> }>('catalog_config').findOne({ _id: 'main' }, { projection: { units: 1 } }),
    hasPermission(user.role, 'sales.create') ? database.collection<{ id: string; divisionId: string; registerName: string }>('cash_sessions').findOne({ cashierUserId: user.id, divisionId: sale.divisionId, status: 'open' }, { projection: { _id: 0, id: 1, divisionId: 1, registerName: 1 } }) : Promise.resolve(null)
  ]);
  const allocated = allocations.reduce((sum, row) => sum.plus(row.amount.toString()), new Decimal(0));
  const outstanding = Decimal.max(0, new Decimal(sale.dueAmount.toString()).minus(allocated)).toFixed(2);
  const receiptIds = [...new Set(allocations.flatMap(row => row.paymentId ? [row.paymentId] : []))];
  const hasUnverifiedPayment = sale.payments.some(row => row.status === 'unverified') || (outstanding === '0.00' && receiptIds.length > 0 &&
    Boolean(await database.collection('customer_payments').findOne({ id: { $in: receiptIds }, status: 'unverified' }, { projection: { _id: 1 } })));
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
  const invoiceStyle = {
    '--invoice-paper-width': invoicePaperWidth(settings), '--invoice-padding': `${settings.printPadding}mm`, '--invoice-font-size': `${settings.textSize}%`,
    '--invoice-shift-x': `${settings.shiftRight}mm`, '--invoice-shift-y': `${settings.shiftDown}mm`,
    '--invoice-extra-top': `${settings.extraTop}mm`, '--invoice-extra-bottom': `${settings.extraBottom}mm`,
    '--invoice-center': settings.autoCenter ? 'auto' : '0'
  } as CSSProperties;
  const currency = settings.currencySymbol;
  return <div className="dashboard-shell invoice-shell"><section className="dashboard-main invoice-page"><div className="invoice-actions no-print"><Link className="page-back-link" href="/dashboard/sales"><ChevronLeft size={15}/> Sales history</Link><PrintButton/></div><article className="invoice-paper" data-invoice-type={settings.invoiceType} style={invoiceStyle}>
    <header className="invoice-heading"><div className="invoice-brand-block">{settings.logoDataUrl && <Image className="invoice-logo" src={settings.logoDataUrl} alt="Business logo" width={260} height={140} unoptimized/>}<p className="eyebrow">{sale.serviceJobId ? 'AQUARIUM SERVICE' : 'AQUARIUM SHOP'}</p><h1>{business?.name || 'Blue Water Aquarium'}</h1>{settings.tagline && <p>{settings.tagline}</p>}{settings.description && <p>{settings.description}</p>}<div className="invoice-business-details">{settings.phone && <span>{settings.phone}</span>}{settings.additionalPhone && <span>{settings.additionalPhone}</span>}{settings.email && <span>{settings.email}</span>}{settings.address && <span>{settings.address}</span>}</div><p>{sale.serviceJobId ? 'Service invoice' : 'Sales invoice'} · {sale.invoiceNumber}</p></div><div className="invoice-status">{invoicePaymentLabel(outstanding, hasUnverifiedPayment)}</div></header>
    <div className="invoice-meta"><div><span>Customer</span><b>{sale.customerName}</b></div><div><span>Invoice date</span><b>{new Date(sale.occurredAt).toLocaleString('en-LK', { timeZone: 'Asia/Colombo' })}</b></div><div><span>Location</span><b>{sale.serviceSite || sale.locationId.replaceAll('-', ' ')}</b></div><div><span>{sale.serviceJobId ? 'Service job' : 'Invoice'}</span><b>{sale.serviceJobNumber || sale.invoiceNumber}</b></div></div>
    <div className="table-wrap invoice-table"><table><thead><tr><th>Item</th><th className="invoice-detail-column">SKU</th><th>Qty</th><th className="invoice-detail-column">Unit price</th><th className="invoice-detail-column">Discount</th><th>Amount</th></tr></thead><tbody>{items.map((item, index) => <tr key={`${sale.id}-${index}`}><td><b>{item.name}</b>{settings.invoiceType === 'thermal' && <small>{item.quantity} × {currency} {item.unitPrice}</small>}</td><td className="invoice-detail-column">{item.sku || '—'}</td><td>{item.quantity}</td><td className="invoice-detail-column">{currency} {item.unitPrice}</td><td className="invoice-detail-column">{currency} {item.discountAmount}</td><td>{currency} {item.netAmount}</td></tr>)}</tbody></table></div>
    <div className="invoice-totals"><div><span>Subtotal</span><b>{currency} {sale.subtotalAmount.toString()}</b></div><div><span>Invoice discount</span><b>{currency} {sale.discountAmount.toString()}</b></div><div className="invoice-total"><span>Total</span><b>{currency} {sale.totalAmount.toString()}</b></div><div><span>Paid at sale</span><b>{currency} {sale.paidAmount.toString()}</b></div><div><span>Outstanding after receipts and credits</span><b>{currency} {outstanding}</b></div></div>
    <section className="invoice-payment"><h2>Payments</h2>{sale.payments.map((payment, index) => <p key={`${payment.method}-${index}`}><span>{payment.method.replaceAll('_', ' ')} · {payment.status}</span><b>{currency} {payment.amount.toString()}</b></p>)}</section>{returns.length > 0 && <section className="invoice-payment"><h2>Returns</h2>{returns.map(row => <p key={String(row.id)}><span>{String(row.returnNumber)} · {String(row.refundMethod).replaceAll('_', ' ')} · {String(row.refundStatus)}</span><b>{currency} {String(row.refundAmount)}</b></p>)}</section>}{sale.notes && <p className="invoice-notes">{sale.notes}</p>}
    {settings.signatureDataUrl && <div className="invoice-signature"><Image src={settings.signatureDataUrl} alt="Authorized signature" width={300} height={128} unoptimized/><span>Authorized signature</span></div>}
    {settings.returnPolicy && <p className="invoice-policy">{settings.returnPolicy}</p>}{settings.warrantyText && <p className="invoice-policy">{settings.warrantyText}</p>}<footer className="invoice-footer">{settings.receiptFooter || 'Thank you for your business.'}</footer></article>{hasPermission(user.role, 'sales.refund') && <div className="no-print"><SaleReturnForm saleId={sale.id} divisionId={sale.divisionId} customerId={typeof sale.customerId === 'string' ? sale.customerId : undefined} userId={user.id} lines={returnLines} tenders={tenders} cashSession={safeCashSession}/></div>}</section></div>;
}
