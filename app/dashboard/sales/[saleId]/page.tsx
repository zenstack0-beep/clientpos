import Link from 'next/link';
import { notFound } from 'next/navigation';
import { ChevronLeft } from 'lucide-react';
import { requireUser } from '@/lib/auth/current-user';
import { hasPermission } from '@/lib/auth/permissions';
import { PrintButton } from '../print-button';
import Decimal from 'decimal.js';
import { SaleReturnForm } from './return-form';
import { overviewDivisionScope } from '@/modules/dashboard/overview';
import { invoicePaymentLabel } from '@/modules/shop/invoice-math';
import { defaultBusinessSettings, readBusinessSettings } from '@/lib/settings/business-settings';
import { BillDocument } from './bill-document';
import { resolveBillFormat } from './bill-format';
import styles from './bill-document.module.css';

export const dynamic = 'force-dynamic';

type SaleDocument = {
  status?: string; void?: boolean;
  id: string; invoiceNumber: string; divisionId: string; locationId: string; customerName: string; customerId?: string | null; items: Array<Record<string, unknown>>;
  subtotalAmount: { toString(): string }; discountAmount: { toString(): string }; totalAmount: { toString(): string };
  paidAmount: { toString(): string }; dueAmount: { toString(): string }; payments: Array<{ method: string; amount: { toString(): string }; status: string }>;
  occurredAt: Date; createdAt: Date; createdByUserId: string; notes: string; serviceJobId?: string; serviceJobNumber?: string; serviceSite?: string;
};

export default async function SaleInvoicePage({ params, searchParams }: { params: Promise<{ saleId: string }>; searchParams?: Promise<{ returnTo?: string; return?: string }> }) {
  const { saleId } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(saleId)) notFound();
  const { user, database } = await requireUser();
  const canReadAll = hasPermission(user.role, 'sales.read.all') || hasPermission(user.role, 'accounting.read');
  if (!canReadAll && !hasPermission(user.role, 'sales.read.own')) notFound();
  const allowed = { id: saleId, divisionId: { $in: overviewDivisionScope(user.role) } };
  const filter = canReadAll ? allowed : { ...allowed, createdByUserId: user.id };
  const sale = await database.collection<SaleDocument>('sales').findOne(filter, { projection: { _id: 0 } });
  if (!sale) notFound();
  const query = await searchParams || {};
  const service = sale.divisionId === 'aquarium-service';
  const listPath = service ? '/dashboard/service/invoices' : '/dashboard/sales';
  const fromHistory = typeof query.returnTo === 'string' && (query.returnTo === listPath || query.returnTo.startsWith(listPath + '?')) ? query.returnTo : listPath;
  const returnHref = '/dashboard/sales/' + encodeURIComponent(saleId) + '?' + new URLSearchParams({ return: '1', returnTo: fromHistory }).toString() + '#return-items';
  const canReturn = hasPermission(user.role, 'sales.refund') && sale.status !== 'void' && sale.void !== true;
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
  const laterPayments = receiptIds.length ? await database.collection<{ id: string; receiptNumber?: string; method: string; status: string }>('customer_payments')
    .find({ id: { $in: receiptIds }, customerId: sale.customerId }, { projection: { _id: 0, id: 1, receiptNumber: 1, method: 1, status: 1 } }).toArray() : [];
  const hasUnverifiedPayment = sale.payments.some(row => row.status === 'unverified') || laterPayments.some(row => row.status === 'unverified');
  const allocatedByPayment = new Map<string, Decimal>();
  for (const row of allocations) {
    if (row.paymentId) allocatedByPayment.set(row.paymentId, (allocatedByPayment.get(row.paymentId) || new Decimal(0)).plus(row.amount.toString()));
  }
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
    returnedQuantity: (returnedByLine.get(lineIndex) || new Decimal(0)).toFixed(3), netAmount: String(item.netAmount), trackStock: item.trackStock === true
  }));
  const tenders = sale.payments.filter(payment => ['cash', 'card', 'bank_transfer'].includes(payment.method)).map(payment => ({
    method: payment.method as 'cash' | 'card' | 'bank_transfer', available: Decimal.max(0, new Decimal(payment.amount.toString()).minus(returnedByMethod.get(payment.method) || 0)).toFixed(2)
  }));
  const hasReturnQuantity = returnLines.some(line => new Decimal(line.soldQuantity).gt(line.returnedQuantity));
  const showReturn = canReturn && hasReturnQuantity;
  const safeCashSession = cashSession ? { id: String(cashSession.id), divisionId: String(cashSession.divisionId), registerName: String(cashSession.registerName) } : null;
  const items = sale.items.map(item => ({
    name: String(item.name), sku: String(item.sku || ''), quantity: String(item.quantity), unitPrice: String(item.unitPrice),
    discountAmount: String(item.discountAmount), netAmount: String(item.netAmount)
  }));
  const format = resolveBillFormat(settings.invoiceType);
  const status = invoicePaymentLabel(outstanding, hasUnverifiedPayment);
  const titleCase = (value: string) => value.replaceAll('_', ' ').replace(/^./, first => first.toUpperCase());
  return <div className="dashboard-shell invoice-shell"><section className="dashboard-main invoice-page">
    <div className={`${styles.toolbar} no-print`}>
      <Link className="page-back-link" href={fromHistory}><ChevronLeft size={15}/> {service ? "Service invoices" : "Sales & Returns"}</Link>
      <strong>Invoice {sale.invoiceNumber}</strong>
    </div>
    {hasUnverifiedPayment && <p className={`${styles.staffNote} no-print`}>Staff only: payment verification pending.</p>}
    <BillDocument format={format} businessName={business?.name || 'Blue Water Aquarium'} settings={settings}
      division={service ? 'Aquarium service' : 'Aquarium shop'} invoiceNumber={sale.invoiceNumber}
      date={new Date(sale.occurredAt).toLocaleString('en-LK', { timeZone: 'Asia/Colombo', dateStyle: 'medium', timeStyle: 'short' })}
      customer={sale.customerName} site={sale.serviceSite || sale.locationId.replaceAll('-', ' ')} jobNumber={sale.serviceJobNumber}
      status={status} paymentUnverified={hasUnverifiedPayment} items={items} subtotal={sale.subtotalAmount.toString()}
      invoiceDiscount={sale.discountAmount.toString()} total={sale.totalAmount.toString()} paidAtIssue={sale.paidAmount.toString()}
      outstanding={outstanding} notes={sale.notes}
      payments={[...sale.payments.map((row, index) => ({ id: `sale-${index}`, label: titleCase(row.method), status: row.status, amount: row.amount.toString() })),
        ...laterPayments.map(row => ({ id: row.id, label: `${titleCase(row.method)}${row.receiptNumber ? ` · ${row.receiptNumber}` : ''}`, status: row.status, amount: allocatedByPayment.get(row.id)?.toFixed(2) || '0.00' }))]}
      returns={returns.map(row => ({ id: String(row.id), label: `${String(row.returnNumber)} · ${titleCase(String(row.refundMethod))}`, status: String(row.refundStatus), amount: String(row.refundAmount) }))}/>
    <div className={`${styles.invoiceActions} no-print`} aria-label="Invoice actions">
      <Link className="outline-button" href={fromHistory}>Close</Link>
      {showReturn && <Link className="outline-button" href={returnHref}>Return items</Link>}
      <PrintButton label="Reprint"/>
    </div>
    {showReturn && <div className={`${styles.invoiceReturn} no-print`}><SaleReturnForm key={query.return === '1' ? 'open' : 'closed'} initiallyOpen={query.return === '1'} saleId={sale.id} divisionId={sale.divisionId}
      customerId={typeof sale.customerId === 'string' ? sale.customerId : undefined} userId={user.id} lines={returnLines} tenders={tenders} cashSession={safeCashSession}/></div>}
  </section></div>;
}
