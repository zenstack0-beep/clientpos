import type { DiscountInput } from './pos-discounts';

type SnapshotAmount = string | { toString(): string };
export type SaleRevisionSnapshot = {
  id: string; invoiceNumber: string; status?: string; void?: boolean; reversal?: { kind: 'void' | 'adjust'; replacementSaleId?: string };
  divisionId: string; locationId: string; customerId?: string | null; cashSessionId?: string | null; notes?: string;
  items: { productId: string; quantity: SnapshotAmount; discountAmount: SnapshotAmount }[];
  payments: { method: string; amount: SnapshotAmount; status: string }[];
};

export type AdjustmentSeed = {
  id: string; invoiceNumber: string; customerId: string; hadCash: boolean; notes: string; returnTo: string;
  items: { productId: string; quantity: string; discount: DiscountInput }[];
  payments: { method: 'cash' | 'customer_advance'; amount: string }[];
};

export function revisionUnavailable(sale: SaleRevisionSnapshot, hasReturn: boolean, hasAllocation: boolean) {
  if (sale.divisionId !== 'aquarium-shop' || sale.locationId !== 'aquarium-shop') return 'Only main Shop invoices can be voided or adjusted here.';
  if (sale.reversal || sale.void || sale.status === 'void') return 'This invoice is already reversed.';
  if (hasReturn || hasAllocation) return 'This invoice already has a return or a later payment. Use the regular return or payment workflow.';
  if (!Array.isArray(sale.items) || !sale.items.length || !Array.isArray(sale.payments)) return 'This older invoice is missing its saved stock or tender details.';
  if (sale.payments.some(row => !(row.method === 'cash' && row.status === 'recorded') && !(row.method === 'customer_advance' && row.status === 'allocated'))) return 'Card, bank and cheque payments need external reconciliation. Use Return items to record an eligible refund; the system does not send it.';
  return '';
}

export function adjustmentSeed(sale: SaleRevisionSnapshot, rawReturnTo?: string): AdjustmentSeed {
  return {
    returnTo: typeof rawReturnTo === 'string' && rawReturnTo.startsWith('/dashboard/sales?') ? rawReturnTo : '/dashboard/sales',
    id: sale.id, invoiceNumber: sale.invoiceNumber, customerId: sale.customerId || '', hadCash: sale.payments.some(row => row.method === 'cash'), notes: sale.notes || '',
    items: sale.items.map(item => ({
      productId: item.productId, quantity: String(item.quantity),
      // Historical line discount contains its allocated share of the bill discount.
      discount: { mode: 'amount', value: String(item.discountAmount) }
    })),
    payments: sale.payments.flatMap(row => row.method === 'cash' || row.method === 'customer_advance' ? [{ method: row.method, amount: String(row.amount) }] : [])
  };
}
