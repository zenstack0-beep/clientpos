// Keep the existing unique index without treating an empty user-facing SKU as a duplicate.
// ':' is outside the accepted SKU alphabet, so generated internal keys cannot collide with entered SKUs.
export const productSkuKey = (sku: string, productId: string) => sku ? sku.toLowerCase() : ':' + productId;
