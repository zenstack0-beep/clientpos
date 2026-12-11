import { describe, expect, it } from 'vitest';
import { selectSyncBatch } from '@/lib/offline/sync-batch';

const operation = (operationId: string, note: string) => ({
  operationId, createdByUserId: '8d5d812c-e4a3-4329-bd00-26af49edc87f', schemaVersion: 1,
  kind: 'customer.create', divisionId: 'aquarium-shop', payload: { recordId: operationId, note }
});

describe('offline push request sizing', () => {
  it('keeps a large CSV import payload in order and splits later operations before the API body limit', () => {
    const operations = [operation('import-1', 'a'.repeat(560_000)), operation('import-2', 'b'.repeat(400_000)), operation('small', 'c')];
    const selected = selectSyncBatch(operations, 'device-1');
    expect(selected.map(item => item.operationId)).toEqual(['import-1']);
    expect(new TextEncoder().encode(JSON.stringify({ deviceId: 'device-1', operations: selected })).byteLength).toBeLessThan(900_000);
    expect(selectSyncBatch(operations.slice(1), 'device-1').map(item => item.operationId)).toEqual(['import-2', 'small']);
  });

  it('still makes progress with one operation that alone exceeds the preferred batch size', () => {
    const oversized = [operation('one-large-operation', 'x'.repeat(950_000)), operation('after', 'small')];
    expect(selectSyncBatch(oversized, 'device-1').map(item => item.operationId)).toEqual(['one-large-operation']);
  });
});
