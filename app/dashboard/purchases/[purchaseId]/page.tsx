import Link from 'next/link';
import Image from 'next/image';
import { notFound } from 'next/navigation';
import Decimal from 'decimal.js';
import { ChevronLeft } from 'lucide-react';
import { requireUser } from '@/lib/auth/current-user';
import { hasPermission } from '@/lib/auth/permissions';
import { VoidPurchase } from './void-purchase';
import styles from '../purchase-layout.module.css';
import { PurchaseReturnForm } from './return-form';
import { PrintButton } from '../../sales/print-button';
import { defaultBusinessSettings, invoicePaperWidth, readBusinessSettings } from '@/lib/settings/business-settings';
import { splitReceiptLine } from '@/modules/purchasing/placements';
import { locationLabel } from '@/modules/expenses/stock-costs';
import type { CSSProperties } from 'react';

export const dynamic = 'force-dynamic';

type PurchaseLine = { allocations?: Array<{ locationId: string; quantity: string }>; productId: string; name: string; sku: string; unitId: string; quantity: { toString(): string }; purchaseUnitCost: { toString(): string }; landedUnitCost: { toString(): string }; totalCost: { toString(): string } };
type PurchaseDocument = { id: string; purchaseNumber: string; supplierInvoiceNumber: string; supplierId: string; supplierName: string; divisionId: string; locationId: string; items: PurchaseLine[]; totalAmount: { toString(): string }; paidAmount: { toString(): string }; dueAmount: { toString(): string }; payments: Array<{ method: string; amount: { toString(): string }; status?: string }>; occurredAt: Date; createdAt: Date; notes?: string; status?: string; void?: boolean; voidReason?: string; voidedAt?: Date };

export default async function PurchaseInvoicePage({ params }: { params: Promise<{ purchaseId: string }> }) {
  const { purchaseId } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(purchaseId)) notFound();
  const { user, database } = await requireUser();
  if (!hasPermission(user.role, 'purchases.manage') && !hasPermission(user.role, 'accounting.read')) notFound();
  const purchase = await database.collection<PurchaseDocument>('purchases').findOne({ id: purchaseId }, { projection: { _id: 0 } });
  if (!purchase) notFound();
  const voided = purchase.status === 'void' || purchase.void === true;
  const business = await database.collection<{ _id: string; name: string; settings?: unknown }>('business_config').findOne({ _id: 'main' }, { projection: { name: 1, settings: 1 } });
  const settings = business?.settings ? readBusinessSettings(business.settings) : defaultBusinessSettings;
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
  const canVoid = user.role === 'owner' && !voided && returns.length === 0 && new Decimal(purchase.totalAmount.toString()).gt(0);
  const items = purchase.items.map(item => ({ name: String(item.name), sku: String(item.sku || ''), quantity: String(item.quantity), purchaseUnitCost: String(item.purchaseUnitCost), landedUnitCost: String(item.landedUnitCost), totalCost: String(item.totalCost) }));

  const destinationRows = purchase.items.flatMap((item,index) => {
    try { return splitReceiptLine(item, purchase.locationId, purchase.divisionId).map(row => ({ ...row, item: item.name, key: index + ':' + row.locationId })); }
    catch { return []; }
  });

  const invoiceStyle = { '--invoice-paper-width': invoicePaperWidth(settings), '--invoice-padding': `${settings.printPadding}mm`, '--invoice-font-size': `${settings.textSize}%`, '--invoice-shift-x': `${settings.shiftRight}mm`, '--invoice-shift-y': `${settings.shiftDown}mm`, '--invoice-extra-top': `${settings.extraTop}mm`, '--invoice-extra-bottom': `${settings.extraBottom}mm`, '--invoice-center': settings.autoCenter ? 'auto' : '0' } as CSSProperties;
  const currency = settings.currencySymbol;
  return <div className="dashboard-shell invoice-shell">
    <section className="dashboard-main invoice-page"><div className="invoice-actions no-print"><Link className="page-back-link" href="/dashboard/purchases"><ChevronLeft size={15}/> Close</Link><div className={styles.invoiceActions}><PrintButton/>{canVoid && <VoidPurchase purchaseId={purchase.id} purchaseNumber={purchase.purchaseNumber} divisionId={purchase.divisionId} lines={returnLines.map(line => ({ lineIndex: line.lineIndex, quantity: new Decimal(line.receivedQuantity).toFixed(line.precision) }))}/>}</div></div><article className="invoice-paper" data-invoice-type={settings.invoiceType} style={invoiceStyle}>
      <header className="invoice-heading"><div className="invoice-brand-block">{settings.logoDataUrl && <Image className="invoice-logo" src={settings.logoDataUrl} alt="Business logo" width={260} height={140} unoptimized/>}<p className="eyebrow">SUPPLIER INVOICE · GOODS RECEIVED</p><h1>{business?.name || 'Blue Water Aquarium'}</h1>{settings.tagline && <p>{settings.tagline}</p>}{settings.description && <p>{settings.description}</p>}<div className="invoice-business-details">{settings.phone && <span>{settings.phone}</span>}{settings.additionalPhone && <span>{settings.additionalPhone}</span>}{settings.email && <span>{settings.email}</span>}{settings.address && <span>{settings.address}</span>}</div><p>Purchase {purchase.purchaseNumber}</p></div><div className="invoice-status">{voided ? 'VOID' : openPayable === '0.00' ? 'SETTLED' : 'PAYABLE'}</div></header>
      {voided && <p className={styles.voided}><b>Voided</b>{purchase.voidedAt && ' · ' + new Date(purchase.voidedAt).toLocaleString('en-LK', { timeZone: 'Asia/Colombo' })}{purchase.voidReason && ' · ' + purchase.voidReason}</p>}
      <div className="invoice-meta"><div><span>Supplier</span><b>{purchase.supplierName}</b></div><div><span>Supplier invoice</span><b>{purchase.supplierInvoiceNumber}</b></div><div><span>Received</span><b>{new Date(purchase.occurredAt).toLocaleString('en-LK', { timeZone: 'Asia/Colombo' })}</b></div><div><span>Location</span><b>{purchase.locationId.replaceAll('-', ' ')}</b></div></div>
      <div className="table-wrap invoice-table"><table><thead><tr><th>Item</th><th className="invoice-detail-column">SKU</th><th>Qty</th><th className="invoice-detail-column">Purchase cost</th><th className="invoice-detail-column">Landed cost</th><th>Amount</th></tr></thead><tbody>{items.map((item, index) => <tr key={`${purchase.id}-${index}`}><td><b>{item.name}</b>{settings.invoiceType === 'thermal' && <small>{item.quantity} × {currency} {item.landedUnitCost}</small>}</td><td className="invoice-detail-column">{item.sku || '—'}</td><td>{item.quantity}</td><td className="invoice-detail-column">{currency} {item.purchaseUnitCost}</td><td className="invoice-detail-column">{currency} {item.landedUnitCost}</td><td>{currency} {item.totalCost}</td></tr>)}</tbody></table></div>
      <div className="invoice-totals"><div><span>Total received</span><b>{currency} {purchase.totalAmount.toString()}</b></div><div><span>Paid at receiving</span><b>{currency} {purchase.paidAmount.toString()}</b></div><div className="invoice-total"><span>Open supplier payable after payments and credits</span><b>{currency} {openPayable}</b></div></div><section className="invoice-payment"><h2>Payments</h2>{purchase.payments.map((payment, index) => <p key={`${payment.method}-${index}`}><span>{payment.method.replaceAll('_', ' ')} · {payment.status || 'recorded'}</span><b>{currency} {payment.amount.toString()}</b></p>)}</section>{returns.length > 0 && <section className="invoice-payment"><h2>Returns</h2>{returns.map(row => <p key={String(row.id)}><span>{String(row.returnNumber)} · {String(row.refundMethod).replaceAll('_', ' ')} · {String(row.refundStatus || 'recorded')}</span><b>{currency} {String(row.refundAmount)}</b></p>)}</section>}{purchase.notes && <p className="invoice-notes">{purchase.notes}</p>}
      {settings.signatureDataUrl && <div className="invoice-signature"><Image src={settings.signatureDataUrl} alt="Authorized signature" width={300} height={128} unoptimized/><span>Authorized signature</span></div>}{settings.returnPolicy && <p className="invoice-policy">{settings.returnPolicy}</p>}{settings.warrantyText && <p className="invoice-policy">{settings.warrantyText}</p>}<footer className="invoice-footer">{settings.receiptFooter || `Purchase and inventory record · ${purchase.purchaseNumber}`}</footer></article>
      {destinationRows.length > 0 && <section className="form-panel no-print"><h2>Stock received by destination</h2><p>Original purchase allocation, before supplier returns.</p>
        <div className="table-wrap"><table><thead><tr><th>Item</th><th>Destination</th><th>Quantity</th><th>Landed cost</th></tr></thead><tbody>
          {destinationRows.map(row => <tr key={row.key}><td>{row.item}</td><td>{locationLabel(row.locationId)}</td><td>{row.quantity}</td><td>{currency} {row.amount}</td></tr>)}
        </tbody></table></div></section>}
      {!voided && hasPermission(user.role, 'purchases.manage') && <div className="no-print"><PurchaseReturnForm purchaseId={purchase.id} divisionId={purchase.divisionId} userId={user.id} lines={returnLines} tenders={tenders} activeCashSession={activeCashSession ? { id: String(activeCashSession.id), divisionId: String(activeCashSession.divisionId) } : undefined}/></div>}
    </section></div>;
}
