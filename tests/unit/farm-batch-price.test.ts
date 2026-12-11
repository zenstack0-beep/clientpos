import type { ClientSession, Db } from 'mongodb';
import { describe, expect, it, vi } from 'vitest';
import { farmBatchPriceSchema } from '@/lib/validation/farm-price';
import { canSetFarmSellingPrice, setFarmBatchSellingPrice } from '@/modules/farm/batches';
import { serviceInvoiceData } from '@/modules/service/invoices';

describe('Farm batch selling price', () => {
  it('preserves explicit zero and rejects invalid prices', () => {
    expect(farmBatchPriceSchema.parse({ sellingUnitPrice: ' 15.2 ' })).toEqual({ sellingUnitPrice: '15.20' });
    expect(farmBatchPriceSchema.parse({ sellingUnitPrice: '0' }).sellingUnitPrice).toBe('0.00');
    for (const sellingUnitPrice of ['', '-1', '1.001', '1e6', '1000000000', 2, null]) {
      expect(farmBatchPriceSchema.safeParse({ sellingUnitPrice }).success).toBe(false);
    }
  });

  it('audits only changed pricing and does not write stock or cost', async () => {
    expect(canSetFarmSellingPrice('owner')).toBe(true);
    expect(canSetFarmSellingPrice('manager')).toBe(true);
    expect(canSetFarmSellingPrice('cashier')).toBe(false);
    expect(canSetFarmSellingPrice('service_technician')).toBe(false);
    const session = {} as ClientSession;
    const findOne = vi.fn().mockResolvedValue({ sellingUnitPrice: '18.00' });
    const updateOne = vi.fn().mockResolvedValue({ matchedCount: 1 });
    const insertOne = vi.fn().mockResolvedValue({});
    const collection = vi.fn((name: string) => name === 'fish_batches' ? { findOne, updateOne } : { insertOne });
    const db = { collection } as unknown as Db;
    const actor = { id: 'manager-user', role: 'manager' };
    await expect(setFarmBatchSellingPrice(db, session, actor, 'batch-a', '21.00')).resolves.toBe('21.00');
    expect(updateOne).toHaveBeenCalledWith({ id: 'batch-a', divisionId: 'fish-farm' }, { $set: { sellingUnitPrice: '21.00', updatedAt: expect.any(Date) }, $inc: { revision: 1 } }, { session });
    expect(insertOne).toHaveBeenCalledWith(expect.objectContaining({ previousSellingUnitPrice: '18.00', sellingUnitPrice: '21.00', actorId: 'manager-user' }), { session });
    await setFarmBatchSellingPrice(db, session, actor, 'batch-a', '18.00');
    expect(updateOne).toHaveBeenCalledTimes(1);
    expect(insertOne).toHaveBeenCalledTimes(1);
    expect(collection.mock.calls.flat()).toEqual(['fish_batches', 'farm_batch_price_history', 'fish_batches']);
  });

  it('prefills the service billing read path, preferring placement rates and retaining legacy/manual behavior', async () => {
    const job = { id: 'job', status: 'completed', customerId: 'customer', serviceLocationId: 'site' };
    const data: Record<string, unknown[]> = {
      service_site_fish_movements: [
        { _id: 'snapshot', sourceBatchId: 'batch-a', species: 'Guppy', quantity: 3, unitSellingPriceAtPlacement: '120.25' },
        { _id: 'free', sourceBatchId: 'batch-a', species: 'Guppy', quantity: 1, unitSellingPriceAtPlacement: '0.00' },
        { _id: 'legacy', sourceBatchId: 'batch-a', species: 'Guppy', quantity: 1 },
        { _id: 'unpriced', sourceBatchId: 'batch-b', species: 'Molly', quantity: 2 }
      ],
      fish_batches: [{ id: 'batch-a', sellingUnitPrice: '200' }]
    };
    const db = { collection: (name: string) => ({
      findOne: async () => job,
      find: () => {
        const chain = { toArray: async () => data[name] ?? [], sort: () => chain, limit: () => chain };
        return chain;
      }
    }) } as unknown as Db;
    const result = await serviceInvoiceData(db, 'job');
    expect(result.recorded).toEqual([
      { id: 'fish:snapshot', description: 'Fish: Guppy', quantity: '3', defaultUnitPrice: '120.25', rateSource: 'placement' },
      { id: 'fish:free', description: 'Fish: Guppy', quantity: '1', defaultUnitPrice: '0.00', rateSource: 'placement' },
      { id: 'fish:legacy', description: 'Fish: Guppy', quantity: '1', defaultUnitPrice: '200.00', rateSource: 'batch' },
      { id: 'fish:unpriced', description: 'Fish: Molly', quantity: '2' }
    ]);
  });
});
