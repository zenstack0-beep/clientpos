import type { ClientSession, Db, Decimal128 } from 'mongodb';

type ReturnLineTotal = { _id: number; quantity: Decimal128; netAmount: Decimal128; costAmount: Decimal128 };
type ReturnTenderTotal = { _id: string; refundAmount: Decimal128; receivableApplied: Decimal128 };
type SaleReturnTotals = { lines: ReturnLineTotal[]; tenders: ReturnTenderTotal[] };

/** Totals for a sale's entire return history, independent of display limits. */
export async function readSaleReturnTotals(database: Db, saleId: string, session?: ClientSession): Promise<SaleReturnTotals> {
  return await database.collection('sale_returns').aggregate<SaleReturnTotals>([
    { $match: { saleId } },
    { $facet: {
      lines: [
        { $unwind: '$lines' },
        { $group: { _id: '$lines.lineIndex', quantity: { $sum: '$lines.quantity' }, netAmount: { $sum: '$lines.netAmount' }, costAmount: { $sum: '$lines.costAmount' } } }
      ],
      tenders: [
        { $group: { _id: '$refundMethod', refundAmount: { $sum: '$refundAmount' }, receivableApplied: { $sum: '$receivableApplied' } } }
      ]
    } }
  ], { session }).next() ?? { lines: [], tenders: [] };
}
