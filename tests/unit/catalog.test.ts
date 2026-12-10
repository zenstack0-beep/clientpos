import { describe, expect, it } from 'vitest';
import { customerSchema } from '../../lib/validation/customer';
import { productSchema } from '../../lib/validation/product';

describe('catalogue input schemas', () => {
  it('normalizes an empty wholesale price as absent', () => {
    const result = productSchema.parse({ name: 'Aquarium filter', sku: 'FLT-01', barcode: '', category: 'Aquarium equipment', type: 'equipment', unitId: 'piece', cost: '25.00', retailPrice: '30.00', wholesalePrice: '', minimumStock: '2', trackStock: true });
    expect(result.wholesalePrice).toBeUndefined();
  });

  it('rejects prices with fractional cents and malformed customer credit limits', () => {
    expect(productSchema.safeParse({ name: 'Filter', sku: 'F1', category: 'Aquarium equipment', type: 'equipment', unitId: 'piece', cost: '1.001', retailPrice: '2', minimumStock: '0' }).success).toBe(false);
    expect(customerSchema.safeParse({ name: 'Customer', creditLimit: '-2' }).success).toBe(false);
  });
});
