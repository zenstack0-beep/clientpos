import Link from 'next/link';
import { notFound } from 'next/navigation';
import { ChevronLeft } from 'lucide-react';
import Decimal from 'decimal.js';
import { requireUser } from '@/lib/auth/current-user';
import { hasPermission } from '@/lib/auth/permissions';
import { defaultBusinessSettings, readBusinessSettings } from '@/lib/settings/business-settings';
import { FARM_SALES_COLLECTION, type FarmSale } from '@/modules/farm/sales';
import { invoicePaymentLabel } from '@/modules/shop/invoice-math';
import { BillDocument } from '@/app/dashboard/sales/[saleId]/bill-document';
import { resolveBillFormat } from '@/app/dashboard/sales/[saleId]/bill-format';
import styles from '@/app/dashboard/sales/[saleId]/bill-document.module.css';
import { PrintButton } from '@/app/dashboard/sales/print-button';
import { farmPaymentLabel } from '../../farm-sale-display';

export const dynamic = 'force-dynamic';

type Amount = { toString(): string };
type FarmReceiptSale = Omit<FarmSale, 'paymentMethod'> & {
  paymentMethod: string;
  paymentStatus?: string;
  customerId?: string;
  customerName?: string;
  dueAmount?: Amount;
};
type LaterPayment = { id: string; receiptNumber?: string; method: string; status: string };

export default async function FarmReceiptPage({ params }: { params: Promise<{ saleId: string }> }) {
  const { saleId } = await params;
  if (!/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(saleId)) notFound();
  const { user, database } = await requireUser();
  if (!hasPermission(user.role, 'farm.manage') || !hasPermission(user.role, 'accounting.read')) notFound();

  const sale = await database.collection<FarmReceiptSale>(FARM_SALES_COLLECTION).findOne({ _id: saleId, divisionId: 'fish-farm' }, {
    projection: { _id: 1, occurredAt: 1, paymentMethod: 1, paymentStatus: 1, customerId: 1, customerName: 1, reference: 1, lines: 1, total: 1, dueAmount: 1 }
  });
  if (!sale) notFound();

  const total = sale.total.toString();
  const dueAtIssue = new Decimal(sale.dueAmount?.toString() ?? (sale.paymentMethod === 'credit' ? total : '0'));
  const [business, allocations] = await Promise.all([
    database.collection<{ _id: string; name?: string; settings?: unknown }>('business_config').findOne({ _id: 'main' }, { projection: { name: 1, settings: 1 } }),
    dueAtIssue.gt(0) && sale.customerId
      ? database.collection<{ amount: Amount; paymentId?: string }>('payment_allocations')
        .find({ saleId, customerId: sale.customerId, divisionId: 'fish-farm' }, { projection: { _id: 0, paymentId: 1, amount: 1 } }).toArray()
      : []
  ]);
  const amounts = new Map<string, Decimal>();
  let allocated = new Decimal(0);
  for (const row of allocations) {
    allocated = allocated.plus(row.amount.toString());
    if (row.paymentId) amounts.set(row.paymentId, (amounts.get(row.paymentId) ?? new Decimal(0)).plus(row.amount.toString()));
  }
  const laterPayments = sale.customerId && amounts.size
    ? await database.collection<LaterPayment>('customer_payments').find({
      id: { $in: [...amounts.keys()] }, customerId: sale.customerId, divisionId: 'fish-farm'
    }, { projection: { _id: 0, id: 1, receiptNumber: 1, method: 1, status: 1 }, sort: { occurredAt: 1, id: 1 } }).toArray()
    : [];
  const settings = business?.settings ? readBusinessSettings(business.settings) : defaultBusinessSettings;
  const outstanding = Decimal.max(0, dueAtIssue.minus(allocated)).toFixed(2);
  const paidAtIssue = Decimal.max(0, new Decimal(total).minus(dueAtIssue)).toFixed(2);
  const unverifiedAtIssue = sale.paymentMethod === 'cheque' || sale.paymentStatus === 'unverified';
  const hasUnverified = unverifiedAtIssue || laterPayments.some(payment => payment.status === 'unverified');
  const payments = [
    ...(new Decimal(paidAtIssue).gt(0) ? [{
      id: 'sale-at-issue', label: farmPaymentLabel(sale.paymentMethod), amount: paidAtIssue,
      status: unverifiedAtIssue ? 'unverified' : 'recorded'
    }] : []),
    ...laterPayments.map(payment => ({
      id: payment.id, label: [farmPaymentLabel(payment.method), payment.receiptNumber].filter(Boolean).join(' · '),
      amount: (amounts.get(payment.id) ?? new Decimal(0)).toFixed(2), status: payment.status
    }))
  ];
  const items = sale.lines.map(line => ({
    name: `${line.species} · ${line.batchCode}`, sku: '', quantity: String(line.quantity),
    unitPrice: line.unitPrice, discountAmount: '0.00', netAmount: line.amount
  }));
  const backHref = '/dashboard/farm#farm-sales';
  return <div className="dashboard-shell invoice-shell"><section className="dashboard-main invoice-page">
    <div className={`${styles.toolbar} no-print`}>
      <Link className="page-back-link" href={backHref}><ChevronLeft size={15} aria-hidden="true"/> Farm sales history</Link>
      <strong>Farm sale</strong>
    </div>
    <BillDocument format={resolveBillFormat(settings.invoiceType)} businessName={business?.name || 'Blue Water Aquarium'} settings={settings}
      division="Fish farm" invoiceNumber={sale._id}
      date={new Date(sale.occurredAt).toLocaleString('en-LK', { timeZone: 'Asia/Colombo', dateStyle: 'medium', timeStyle: 'short' })}
      customer={sale.customerName || 'Walk-in customer'} site="Fish farm"
      status={invoicePaymentLabel(outstanding, hasUnverified)} paymentUnverified={hasUnverified && new Decimal(outstanding).isZero()} items={items}
      subtotal={total} invoiceDiscount="0.00" total={total} paidAtIssue={paidAtIssue} outstanding={outstanding}
      notes={sale.reference ? `Reference: ${sale.reference}` : ''} payments={payments} returns={[]}/>
    <div className={`${styles.invoiceActions} no-print`} aria-label="Farm receipt actions">
      <Link className="outline-button" href={backHref}>Close</Link>
      <PrintButton label="Print Farm receipt"/>
    </div>
  </section></div>;
}
