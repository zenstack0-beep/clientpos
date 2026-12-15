import { describe, expect, it } from 'vitest';
import { buildProductDuplicateInput } from '@/lib/catalog/duplicate-product';

describe('product duplication', () => {
  it('creates a new catalogue definition without copying identity or stock balances', () => {
    const source = { id: 'old-id', name: 'Goldfish food', sku: 'FOOD-1', onHand: '45', stockValue: '300.00' };
    const duplicate = buildProductDuplicateInput({
      name: 'Goldfish food bulk', sku: 'FOOD-2', barcode: '', description: 'Bulk pack', brand: 'AquaFeed', category: 'Food', type: 'food',
      supplierId: '2ad2f341-a32a-4c20-96f1-c72f28b09f8b', unitId: 'pack', cost: '0.00', retailPrice: '15.00', wholesalePrice: '12.00', minimumStock: '4', trackStock: true
    });
    expect(duplicate.sku).toBe('FOOD-2');
    expect(duplicate.unitId).toBe('pack');
    expect(duplicate.trackStock).toBe(true);
    expect(duplicate.brand).toBe('AquaFeed');
    expect(duplicate.supplierId).toBe('2ad2f341-a32a-4c20-96f1-c72f28b09f8b');
    expect(duplicate).not.toHaveProperty('id');
    expect(duplicate).not.toHaveProperty('onHand');
    expect(duplicate).not.toHaveProperty('stockValue');
    expect(source.onHand).toBe('45');
  });

  it('allows blank codes on a duplicate, but rejects invalid entered SKUs', () => {
    const draft = {
      name: 'Copy', sku: '', barcode: '', description: '', brand: '', category: 'Food', type: 'food',
      unitId: 'pack', cost: '0.00', retailPrice: '0.00', minimumStock: '4', trackStock: true
    };
    expect(buildProductDuplicateInput(draft)).toMatchObject({ sku: '', barcode: '' });
    expect(() => buildProductDuplicateInput({ ...draft, sku: 'bad sku' })).toThrow();
    expect(() => buildProductDuplicateInput({ ...draft, sku: ':internal-key' })).toThrow();
  });
});
