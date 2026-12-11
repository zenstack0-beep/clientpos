export type PurchaseRefundTender = { method: 'cash' | 'bank_transfer'; available: string };

export function availablePurchaseRefundTenders(tenders: PurchaseRefundTender[]): PurchaseRefundTender[] {
  return tenders.filter(row => Number.isFinite(Number(row.available)) && Number(row.available) > 0);
}
