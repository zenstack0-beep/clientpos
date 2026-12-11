import { productSchema } from '@/lib/validation/product';

export type ProductDuplicateDraft = {
  name: string;
  sku: string;
  barcode: string;
  description: string;
  brand: string;
  supplierId?: string;
  category: string;
  type: 'live_fish' | 'equipment' | 'accessory' | 'food' | 'medicine' | 'consumable' | 'service' | 'non_stock';
  unitId: string;
  cost: string;
  retailPrice: string;
  wholesalePrice?: string;
  minimumStock: string;
  trackStock: boolean;
};

export function buildProductDuplicateInput(draft: ProductDuplicateDraft) {
  return productSchema.parse({
    name: draft.name,
    sku: draft.sku,
    barcode: draft.barcode,
    description: draft.description,
    brand: draft.brand,
    supplierId: draft.supplierId || '',
    category: draft.category,
    type: draft.type,
    unitId: draft.unitId,
    cost: draft.cost,
    retailPrice: draft.retailPrice,
    wholesalePrice: draft.wholesalePrice || '',
    minimumStock: draft.minimumStock,
    trackStock: draft.trackStock
  });
}
