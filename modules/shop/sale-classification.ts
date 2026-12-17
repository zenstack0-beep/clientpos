import Decimal from 'decimal.js';
import type { Document } from 'mongodb';

export const shopSaleTypes = ['wholesale', 'retail', 'unclassified'] as const;
export type ShopSaleType = (typeof shopSaleTypes)[number];
export type ShopSalesBreakdown = Record<ShopSaleType, { amount: string; count: number; average: string }>;

export const isShopSaleType = (value: unknown): value is ShopSaleType =>
  shopSaleTypes.some(type => type === value);

// Older invoices did not store their sale type. Use the linked customer's current
// category only for those invoices; never reclassify an invoice with a saved type.
export function shopSaleClassificationStages(): Document[] {
  return [
    { $set: { legacyCustomerId: { $cond: [
      { $in: ['$saleType', ['wholesale', 'retail']] }, null, { $ifNull: ['$customerId', null] }
    ] } } },
    { $lookup: { from: 'customers', localField: 'legacyCustomerId', foreignField: 'id',
      pipeline: [{ $project: { _id: 0, type: 1 } }, { $limit: 1 }], as: 'legacyCustomerType' } },
    { $set: { reportSaleType: { $switch: { branches: [
      { case: { $in: ['$saleType', ['wholesale', 'retail']] }, then: '$saleType' },
      { case: { $in: [{ $ifNull: ['$customerId', ''] }, ['', null]] }, then: 'retail' },
      { case: { $in: [{ $first: '$legacyCustomerType.type' }, ['wholesale', 'retail']] }, then: { $first: '$legacyCustomerType.type' } }
    ], default: 'unclassified' } } } },
    { $unset: ['legacyCustomerId', 'legacyCustomerType'] }
  ];
}

export function shopSalesBreakdown(rows: Document[]): ShopSalesBreakdown {
  const empty = () => ({ amount: '0.00', count: 0, average: '0.00' });
  const result: ShopSalesBreakdown = { wholesale: empty(), retail: empty(), unclassified: empty() };
  for (const row of rows) {
    if (!isShopSaleType(row._id)) continue;
    const count = Number(row.count || 0);
    const amount = new Decimal(String(row.amount ?? '0'));
    result[row._id] = { amount: amount.toFixed(2, Decimal.ROUND_HALF_UP), count,
      average: count ? amount.div(count).toFixed(2, Decimal.ROUND_HALF_UP) : '0.00' };
  }
  return result;
}
