import type { Db } from 'mongodb';
import { FARM_SALES_COLLECTION } from '@/modules/farm/sales';
import { decimal, money } from '@/lib/financial/decimal';
import { activityNetChange, buildAccountStatement, type AccountActivityInput } from './statements';

type PaymentPart = { id?: string; method?: string; amount?: { toString(): string } | string; status?: string };
type LedgerDocument = {
  id: string;
  invoiceNumber?: string;
  purchaseNumber?: string;
  receiptNumber?: string;
  divisionId?: string;
  total?: { toString(): string } | string;
  totalAmount?: { toString(): string } | string;
  paidAmount?: { toString(): string } | string;
  dueAmount?: { toString(): string } | string;
  reversal?: { reversalId: string; kind: 'void' | 'adjust'; occurredAt: Date };
  amount?: { toString(): string } | string;
  balance?: { toString(): string } | string;
  advance?: { toString(): string } | string;
  saleId?: string;
  refundMethod?: string;
  refundAmount?: { toString(): string } | string;
  returnNumber?: string;
  payments?: PaymentPart[];
  method?: string;
  status?: string;
  occurredAt?: Date;
  createdAt?: Date;
};

const value = (amount: LedgerDocument['amount'] | LedgerDocument['totalAmount'] | LedgerDocument['paidAmount'] | LedgerDocument['balance'] | LedgerDocument['advance']) => String(amount ?? '0.00');
const timestamp = (date?: Date) => date || new Date(0);
const readable = (value: string) => value.replaceAll('_', ' ');

function appendInvoiceActivities(entries: AccountActivityInput[], row: LedgerDocument, kind: 'sale' | 'purchase') {
  const occurredAt = timestamp(row.occurredAt), createdAt = timestamp(row.createdAt);
  const reference = kind === 'sale' ? row.invoiceNumber || row.id : row.purchaseNumber || row.id;
  const amountField = value(row.totalAmount);
  entries.push({ id: `${row.id}:invoice`, occurredAt, createdAt, reference, description: kind === 'sale' ? 'Sales invoice' : 'Goods received', direction: 'increase', amount: amountField });

  const paymentParts = row.payments || [];
  paymentParts.forEach((payment, index) => {
    // An internal advance is a prior receipt, not another payment into the account.
    if (kind === 'sale' && payment.method === 'customer_advance') return;
    const amount = value(payment.amount);
    entries.push({ id: `${row.id}:initial-payment:${index}`, occurredAt, createdAt, reference, description: `${kind === 'sale' ? 'Paid at sale' : 'Paid at receiving'} · ${readable(payment.method || 'payment')}${payment.status ? ` · ${readable(payment.status)}` : ''}`, direction: 'decrease', amount, order: index + 1 });
  });
  if (paymentParts.length === 0 && Number(value(row.paidAmount)) > 0) {
    entries.push({ id: `${row.id}:initial-payment`, occurredAt, createdAt, reference, description: kind === 'sale' ? 'Paid at sale' : 'Paid at receiving', direction: 'decrease', amount: value(row.paidAmount), order: 1 });
  }
}

function appendLaterPayment(entries: AccountActivityInput[], row: LedgerDocument, kind: 'customer' | 'supplier') {
  entries.push({
    id: row.id,
    occurredAt: timestamp(row.occurredAt),
    createdAt: timestamp(row.createdAt),
    reference: row.receiptNumber || row.id,
    description: `${kind === 'customer' ? 'Customer receipt' : 'Supplier payment'}${row.method ? ` · ${readable(row.method)}` : ''}${row.status ? ` · ${readable(row.status)}` : ''}`,
    direction: 'decrease',
    amount: value(row.amount)
  });
}

export async function readCustomerStatement(database: Db, customerId: string) {
  const [sales, farmSales, receipts, credits, summary] = await Promise.all([
    database.collection<LedgerDocument>('sales').find({ customerId }, { projection: { _id: 0, id: 1, invoiceNumber: 1, divisionId: 1, totalAmount: 1, paidAmount: 1, dueAmount: 1, reversal: 1, payments: 1, occurredAt: 1, createdAt: 1 }, sort: { occurredAt: -1, createdAt: -1 } }).toArray(),
    database.collection<LedgerDocument>(FARM_SALES_COLLECTION).find({ customerId, divisionId: 'fish-farm', paymentMethod: 'credit' }, { projection: { _id: 0, id: 1, invoiceNumber: 1, total: 1, occurredAt: 1, createdAt: 1 } }).toArray(),
    database.collection<LedgerDocument>('customer_payments').find({ customerId }, { projection: { _id: 0, id: 1, receiptNumber: 1, amount: 1, method: 1, status: 1, occurredAt: 1, createdAt: 1 }, sort: { occurredAt: -1, createdAt: -1 } }).toArray(),
    database.collection<LedgerDocument>('sale_returns').find({ customerId, refundMethod: 'customer_credit' }, { projection: { _id: 0, id: 1, returnNumber: 1, refundAmount: 1, refundMethod: 1, occurredAt: 1, createdAt: 1 }, sort: { occurredAt: -1, createdAt: -1 } }).toArray(),
    database.collection<LedgerDocument>('customer_balances').findOne({ customerId }, { projection: { _id: 0, balance: 1, advance: 1 } })
  ]);
  const entries: AccountActivityInput[] = [];
  sales.forEach(sale => {
    appendInvoiceActivities(entries, sale, 'sale');
    const reversedBalance = decimal(value(sale.dueAmount)).plus((sale.payments || []).filter(payment => payment.method === 'customer_advance').reduce((sum, payment) => sum.plus(value(payment.amount)), decimal('0')));
    if (sale.reversal && reversedBalance.gt(0)) entries.push({
      id: sale.reversal.reversalId, occurredAt: sale.reversal.occurredAt, createdAt: sale.reversal.occurredAt,
      reference: sale.invoiceNumber || sale.id, description: sale.reversal.kind === 'adjust' ? 'Invoice reversed for replacement' : 'Invoice voided',
      direction: 'decrease', amount: reversedBalance.toFixed(2)
    });
  });
  const recordedSales = new Set(sales.filter(sale => sale.divisionId === 'fish-farm').map(sale => sale.id));
  for (const sale of farmSales) {
    if (recordedSales.has(sale.id)) continue;
    entries.push({
      id: `farm:${sale.id}:invoice`, occurredAt: timestamp(sale.occurredAt), createdAt: timestamp(sale.createdAt ?? sale.occurredAt),
      reference: sale.invoiceNumber || sale.id, description: 'Farm sales invoice', direction: 'increase', amount: value(sale.total)
    });
  }
  receipts.forEach(receipt => appendLaterPayment(entries, receipt, 'customer'));
  credits.forEach(credit => entries.push({ id: credit.id, occurredAt: timestamp(credit.occurredAt), createdAt: timestamp(credit.createdAt), reference: credit.returnNumber || credit.id, description: 'Sales return credit', direction: 'decrease', amount: value(credit.refundAmount) }));
  const currentReceivable = value(summary?.balance), currentAdvance = value(summary?.advance);
  const opening = money(decimal(currentReceivable).minus(currentAdvance).minus(activityNetChange(entries))).toFixed(2);
  return { currentReceivable, currentAdvance, statement: buildAccountStatement(entries, opening) };
}

export async function readSupplierStatement(database: Db, supplierId: string) {
  const [purchases, payments, credits, summary] = await Promise.all([
    database.collection<LedgerDocument>('purchases').find({ supplierId }, { projection: { _id: 0, id: 1, purchaseNumber: 1, totalAmount: 1, paidAmount: 1, payments: 1, occurredAt: 1, createdAt: 1 }, sort: { occurredAt: -1, createdAt: -1 } }).toArray(),
    database.collection<LedgerDocument>('supplier_payments').find({ supplierId }, { projection: { _id: 0, id: 1, receiptNumber: 1, amount: 1, method: 1, status: 1, occurredAt: 1, createdAt: 1 }, sort: { occurredAt: -1, createdAt: -1 } }).toArray(),
    database.collection<LedgerDocument>('purchase_returns').find({ supplierId, refundMethod: 'supplier_credit' }, { projection: { _id: 0, id: 1, returnNumber: 1, refundAmount: 1, occurredAt: 1, createdAt: 1 }, sort: { occurredAt: -1, createdAt: -1 } }).toArray(),
    database.collection<LedgerDocument>('supplier_balances').findOne({ supplierId }, { projection: { _id: 0, balance: 1, advance: 1 } })
  ]);
  const entries: AccountActivityInput[] = [];
  purchases.forEach(purchase => appendInvoiceActivities(entries, purchase, 'purchase'));
  payments.forEach(payment => appendLaterPayment(entries, payment, 'supplier'));
  credits.forEach(credit => entries.push({ id: credit.id, occurredAt: timestamp(credit.occurredAt), createdAt: timestamp(credit.createdAt), reference: credit.returnNumber || credit.id, description: 'Purchase return supplier credit', direction: 'decrease', amount: value(credit.refundAmount) }));
  const currentPayable = value(summary?.balance), currentAdvance = value(summary?.advance);
  const opening = money(decimal(currentPayable).minus(currentAdvance).minus(activityNetChange(entries))).toFixed(2);
  return { currentPayable, currentAdvance, statement: buildAccountStatement(entries, opening) };
}
