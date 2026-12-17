import { Decimal128, type Db, type Document } from 'mongodb';
import { money } from '@/lib/financial/decimal';

const zero = Decimal128.fromString('0.00');
const scope = { divisionId: 'fish-farm', paymentMethod: 'credit', dueAmount: { $gt: zero } };
const farmSales = 'farm_sales';

function outstandingStages(): Document[] {
  return [
    { $lookup: { from: 'payment_allocations', localField: '_id', foreignField: 'saleId', let: { billedCustomer: '$customerId' }, pipeline: [
      { $match: { divisionId: 'fish-farm', $expr: { $eq: ['$customerId', '$$billedCustomer'] } } },
      { $group: { _id: null, paid: { $sum: '$amount' } } }
    ], as: 'allocations' } },
    { $set: { outstanding: { $max: [zero, { $subtract: [
      '$dueAmount', { $ifNull: [{ $first: '$allocations.paid' }, zero] }
    ] }] } } }
  ];
}

export async function readFarmOutstandingBySale(db: Db, saleIds: readonly string[]): Promise<Record<string, string>> {
  if (!saleIds.length) return {};
  const rows = await db.collection(farmSales).aggregate<{ _id: string; outstanding: Decimal128 }>([
    { $match: { ...scope, _id: { $in: saleIds } } }, ...outstandingStages(), { $project: { outstanding: 1 } }
  ], { maxTimeMS: 7000 }).toArray();
  return Object.fromEntries(rows.map(row => [row._id, money(row.outstanding.toString()).toFixed(2)]));
}

export type FarmCreditSummary = { periodCount: number; periodSales: string; outstanding: string; openCount: number };

export async function readFarmCreditSummary(db: Db, dates: { start: Date; endExclusive: Date }): Promise<FarmCreditSummary> {
  const [row] = await db.collection(farmSales).aggregate<{
    period: { amount: Decimal128; count: number }[]; due: { amount: Decimal128; count: number }[]
  }>([
    { $match: scope },
    { $facet: {
      period: [
        { $match: { occurredAt: { $gte: dates.start, $lt: dates.endExclusive } } },
        { $group: { _id: null, amount: { $sum: '$total' }, count: { $sum: 1 } } }
      ],
      due: [
        ...outstandingStages(), { $match: { outstanding: { $gt: zero } } },
        { $group: { _id: null, amount: { $sum: '$outstanding' }, count: { $sum: 1 } } }
      ]
    } }
  ], { maxTimeMS: 7000 }).toArray();
  return {
    periodCount: row?.period[0]?.count ?? 0,
    periodSales: money(row?.period[0]?.amount.toString() ?? '0').toFixed(2),
    outstanding: money(row?.due[0]?.amount.toString() ?? '0').toFixed(2),
    openCount: row?.due[0]?.count ?? 0
  };
}
