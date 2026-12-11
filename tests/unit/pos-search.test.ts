import { describe, expect, it } from 'vitest';
import { filterPosProducts, matchScannedProduct } from '@/lib/shop/pos-search';

const products = [
  { id: 'one', name: 'Goldfish flakes', sku: 'FOOD-1', barcode: '955001', category: 'Food' },
  { id: 'two', name: 'Filter sponge', sku: 'FILTER-1', barcode: '955002', category: 'Equipment' },
  { id: 'three', name: 'Snail food', sku: 'FOOD-2', category: 'Food' }
];

describe('POS product lookup', () => {
  it('searches names, SKUs and barcodes and applies category filters', () => {
    expect(filterPosProducts(products, '955001', '')).toEqual([products[0]]);
    expect(filterPosProducts(products, 'food-2', 'Food')).toEqual([products[2]]);
    expect(filterPosProducts(products, 'food', 'Equipment')).toEqual([]);
  });

  it('resolves scanner input by exact barcode, then exact SKU', () => {
    expect(matchScannedProduct(products, ' 955002 ')).toBe(products[1]);
    expect(matchScannedProduct(products, 'food-1')).toBe(products[0]);
    expect(matchScannedProduct(products, '955')).toBeNull();
    expect(matchScannedProduct(products, '')).toBeNull();
  });

  it('does not choose an ambiguous barcode match', () => {
    const duplicates = [...products, { ...products[0], id: 'duplicate' }];
    expect(matchScannedProduct(duplicates, '955001')).toBeNull();
  });
});
